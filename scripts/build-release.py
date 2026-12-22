#!/usr/bin/env python3
"""Build a static release or compatibility recovery; never touches browser data."""
import argparse
import hashlib
from pathlib import Path
import shutil

LEGACY_COMMIT = '963f50b17859b96b08584e93b5c365e8453d3cf5'
LEGACY_BLOBS = {
    'app.js': '64709cb43841e32ab3d9e78653ccf7648aa6ff8e',
    'index.html': 'f3848a5fa895673f08e7c07e983abfa47ae2420e',
    'db.js': '042af67c17a3455ef152c093033eb357bc855c63',
    'sw.js': '87d7394d9406e446b5f936400d88cd809afc1704',
}
RUNTIME = ('index.html', 'app.js', 'ai.js', 'db.js', 'util.js', 'domain.js',
           'seed.js', 'artefact.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
           'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png')


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f'Ancre de récupération introuvable ou ambiguë : {old[:80]}')
    return text.replace(old, new, 1)


def block(text, start, end):
    a = text.index(start)
    b = text.index(end, a + len(start))
    return text[a:b]


def git_blob(path):
    data = path.read_bytes()
    return hashlib.sha1(f'blob {len(data)}\0'.encode() + data).hexdigest()


def verify_legacy(root):
    for name, expected in LEGACY_BLOBS.items():
        if git_blob(root / name) != expected:
            raise ValueError(f'{name} ne correspond pas à la version de production {LEGACY_COMMIT}')


def copy_runtime(root, output):
    if output.exists():
        raise ValueError('Le dossier de sortie doit être nouveau (aucun effacement automatique).')
    output.mkdir(parents=True)
    for name in RUNTIME:
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, target)


def recovery(legacy, current, output):
    verify_legacy(legacy)
    # v2 security/storage modules with the prior independent v1 navigation and UI.
    copy_runtime(current, output)
    for name in ('styles.css', 'manifest.webmanifest', 'seed.js', 'artefact.js'):
        shutil.copyfile(legacy / name, output / name)
    old = (legacy / 'app.js').read_text(encoding='utf-8')
    new = (current / 'app.js').read_text(encoding='utf-8')
    old = replace_once(old, 'compressImage, normalizeRecipe, download, extractJson,',
                       'compressImage, normalizeRecipe, download, extractJson, safePhoto, ingredientsToEditText,')
    old = replace_once(old, 'import { ARTEFACT } from "./artefact.js";',
                       'import { ARTEFACT } from "./artefact.js";\nimport { validateRecipe, createBackup, prepareRestore } from "./domain.js";')
    old = replace_once(old, 'shopping: [],', 'shopping: [], plan: [], pantry: [], cooking: null,')
    old = replace_once(old, 'state.shopping = await db.all("shopping");',
                       '''state.shopping = await db.all("shopping");
  for (const id of ["plan", "pantry", "cooking"]) {
    const record = await db.get("meta", id);
    if (record) state[id] = record.value;
  }
  state.recipes = state.recipes.map(r => ({ ...r, photo: safePhoto(r.photo) }));''')
    # Previous UI without forced reload, unsafe pictures or unvalidated imports.
    start, end = '    navigator.serviceWorker.register(', '\n  }\n}'
    old = replace_once(old, block(old, start, end), block(new, start, end))
    a, b = '/** Lance une action IA qui renvoie une recette', '/** Lance une action IA qui renvoie du texte.'
    old = replace_once(old, block(old, a, b), block(new, a, b))
    a, b = 'async function importFile(', '/* ------------------------------------------------------------------ */'
    old = replace_once(old, block(old, a, b), block(new, a, b))
    # Merge-only recovery imports; never offer store-wide replacement.
    old = replace_once(old, '    const source = choice.exact ? { recipes: [], shopping: [], plan: [], pantry: [], cooking: null } : state;',
                       '    if (choice.exact) return toast("La restauration intégrale est désactivée en mode récupération.");\n    const source = state;')
    old = old.replace('${initial.full ? `<p><label><input id="exact" type="checkbox" /> Restauration intégrale : remplacer les données locales par celles de ce fichier (les ajouts locaux seront effacés)</label></p>` : ""}', '')
    for source, target in [('src="${r.photo}"', 'src="${esc(safePhoto(r.photo))}"'),
                           ('src="${photo}"', 'src="${esc(safePhoto(photo))}"'),
                           ('src="${img}"', 'src="${esc(safePhoto(img))}"'),
                           ('href="${image}" download','href="${esc(safePhoto(image))}" download'),
                           ('${esc(ingredientsToText(r.ingredients))}', '${esc(ingredientsToEditText(r.ingredients))}'),
                           ('value="${r.servings}"','value="${esc(r.servings)}"'),
                           ('value="${r.prepTime || ""}"','value="${esc(r.prepTime || "")}"'),
                           ('value="${r.cookTime || ""}"','value="${esc(r.cookTime || "")}"'),
                           ('data-id="${it.id}"','data-id="${esc(it.id)}"'),
                           ('data-rm="${it.id}"','data-rm="${esc(it.id)}"'),
                           ('const groups = {};','const groups = Object.create(null);')]:
        old = old.replace(source, target)
    old = replace_once(old, 'ingredients: d.ingredients.split("\\n").map(parseIngredient).filter(Boolean)',
                       'ingredients: existing && d.ingredients === ingredientsToEditText(r.ingredients) ? r.ingredients : d.ingredients.split("\\n").map(parseIngredient).filter(Boolean)')
    old = replace_once(old, '    await db.del("recipes", r.id);',
                       '''    await db.del("recipes", r.id);
    await setMeta("plan", state.plan.filter(slot => slot.recipeId !== r.id));
    if (state.cooking?.recipeId === r.id) await setMeta("cooking", null);''')
    # The emergency settings offer a full v2 backup, no wipe and no direct API.
    a, b = 'function renderSettings() {', '// Android (Chrome, Samsung Internet)'
    settings = '''function renderSettings() {
  setTop("Réglages · récupération");
  view.innerHTML = `<section class="block">
    <h3>Mode récupération</h3>
    <p>L’ancienne interface fonctionne avec tes données v2. Menus, frigo et session de cuisine sont conservés sans être affichés ici. Ne désinstalle pas l’application et ne vide pas ses données.</p>
    <p>Les fonctions IA utilisent uniquement le mode copier-coller dans cette version de secours.</p>
    <button class="btn primary" id="export">⬇️ Exporter la sauvegarde complète (.json)</button>
    <label class="btn">⬆️ Fusionner une sauvegarde<input type="file" accept=".json,application/json" id="import" hidden /></label>
  </section>`;
  $("#export").onclick = () => download("mes-recettes-recuperation.json", JSON.stringify(createBackup(state), null, 2));
  $("#import").onchange = e => importFile(e.target.files[0]);
}

'''
    old = replace_once(old, block(old, a, b), settings)
    old = replace_once(old, 'init();', 'init().catch(showError);')
    (output / 'app.js').write_text(old, encoding='utf-8')
    ai = (output / 'ai.js').read_text(encoding='utf-8')
    ai = replace_once(ai, 'provider: s.provider || DEFAULTS.provider,', 'provider: "manual",')
    (output / 'ai.js').write_text(ai, encoding='utf-8')
    worker = (output / 'sw.js').read_text(encoding='utf-8')
    worker = replace_once(worker, 'const CACHE = PREFIX + "v5";', 'const CACHE = PREFIX + "recovery-v1";')
    (output / 'sw.js').write_text(worker, encoding='utf-8')
    html = (legacy / 'index.html').read_text(encoding='utf-8')
    current_html = (current / 'index.html').read_text(encoding='utf-8')
    csp = next(line for line in current_html.splitlines() if 'Content-Security-Policy' in line)
    html = replace_once(html, '<title>Mes Recettes</title>', '<title>Mes Recettes · récupération</title>\n' + csp)
    html = replace_once(html, '<main id="view" class="view"></main>',
                        '<p id="recovery-notice" role="status" style="text-align:center;padding:8px;background:#ffe4b4;color:#442600">Mode récupération · tes données restent sur cet appareil.</p>\n  <main id="view" class="view"></main>')
    (output / 'index.html').write_text(html, encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['current', 'recovery'], required=True)
    parser.add_argument('--current-dir', type=Path, required=True)
    parser.add_argument('--legacy-dir', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.mode == 'recovery':
        if args.legacy_dir is None:
            parser.error('--legacy-dir est requis pour la récupération')
        recovery(args.legacy_dir, args.current_dir, args.output)
    else:
        copy_runtime(args.current_dir, args.output)
    print(f'Build {args.mode} prêt : {args.output}')
