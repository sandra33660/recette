import { db, loadSettings, saveSettings } from "./db.js";
import {
  uid, esc, md, minutes, ingredientText, ingredientsToText, parseIngredient,
  compressImage, normalizeRecipe, download, extractJson, safePhoto, ingredientsToEditText,
} from "./util.js";
import {
  askAI, setManualHandler, aiSettings, saveAiSettings, aiLabel, PROVIDERS, PRESETS, DEFAULTS,
  RECIPE_ACTIONS, TEXT_ACTIONS, textAction, planAction, planStructuredAction, parseRecipeReply, RECIPE_FORMAT,
} from "./ai.js";
import { SEED } from "./seed.js";
import { ARTEFACT } from "./artefact.js";
import { validateRecipe, createBackup, prepareRestore, aggregateShopping, shoppingItem, pantryMatches,
  localDate, inDays, planShopping, durationMinutes, normalizeCooking, validatePlanReply } from "./domain.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $("#view");
const topbar = $("#topbar");

const state = {
  recipes: [],
  shopping: [],
  plan: [], pantry: [], cooking: null,
  filter: { q: "", cat: "all" },
};

const CATEGORIES = ["Apéritif", "Entrée", "Plat", "Accompagnement", "Dessert", "Petit-déjeuner", "Boisson", "Sauce", "Pain", "Autre"];

/* ------------------------------------------------------------------ */
/*  Démarrage                                                          */
/* ------------------------------------------------------------------ */

async function init() {
  state.recipes = await db.all("recipes");
  state.shopping = await db.all("shopping");
  for (const id of ["plan", "pantry", "cooking"]) {
    const record = await db.get("meta", id);
    if (record) state[id] = record.value;
  }
  // Old imported images are sanitized before any rendering.
  state.recipes = state.recipes.map(r => ({ ...r, photo: safePhoto(r.photo) }));
  const settings = loadSettings();
  if (!settings.seeded && state.recipes.length === 0) {
    const seeded = SEED.map((r) => normalizeRecipe(r));
    await db.putMany("recipes", seeded);
    state.recipes = seeded;
    saveSettings({ ...settings, seeded: true });
  }
  // Une seule fois : ajoute les recettes de l'ancien artefact (sans doublon de titre)
  const reglages = loadSettings();
  if (!reglages.artefact1) {
    const titres = new Set(state.recipes.map((r) => norm(r.title)));
    const nouvelles = ARTEFACT.filter((r) => !titres.has(norm(r.title))).map((r) => normalizeRecipe(r));
    if (nouvelles.length) {
      await db.putMany("recipes", nouvelles);
      state.recipes.push(...nouvelles);
    }
    saveSettings({ ...reglages, artefact1: true });
    if (nouvelles.length) setTimeout(() => toast(`${nouvelles.length} recettes de ton ancien livre ajoutées ✓`), 600);
  }
  setManualHandler(manualAI);
  window.addEventListener("hashchange", render);
  render();
  receiveSharedRecipe().catch(() => toast("Impossible de récupérer le partage."));
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
      if (reg.waiting) toast("Nouvelle version disponible : ferme puis rouvre l’appli quand tu as fini.");
      reg.addEventListener("updatefound", () => {
        reg.installing?.addEventListener("statechange", e => {
          if (e.target.state === "installed" && navigator.serviceWorker.controller) toast("Mise à jour prête : ferme puis rouvre l’appli quand tu as fini.");
        });
      });
      return reg.update();
    }).catch(() => {});

  }
}

function render() {
  const hash = location.hash.replace(/^#\/?/, "");
  const [route, id] = hash.split("/");
  window.scrollTo(0, 0);
  const tab = { "": "recettes", r: "recettes", edit: "recettes", new: "recettes", ia: "ia", menu: "menu", frigo: "frigo", courses: "courses", reglages: "reglages" }[route] || "recettes";
  $$("#tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  switch (route) {
    case "r": return renderRecipe(id ? decodeURIComponent(id) : "");
    case "edit": return renderEdit(id ? decodeURIComponent(id) : null);
    case "new": return renderEdit(null);
    case "ia": return renderAI();
    case "menu": return renderMenu();
    case "frigo": return renderPantry();
    case "courses": return renderShopping();
    case "reglages": return renderSettings();
    default: return renderList();
  }
}

function setTop(title, { back, actions = "" } = {}) {
  topbar.innerHTML = `
    ${back ? `<a class="icon-btn" href="${back}" aria-label="Retour">‹</a>` : `<span class="brand">🍲</span>`}
    <h1>${esc(title)}</h1>
    <div class="top-actions">${actions}</div>`;
}

/* ------------------------------------------------------------------ */
/*  Petits outils d'interface                                          */
/* ------------------------------------------------------------------ */

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

function modal(html, { onClose } = {}) {
  const root = $("#modal-root");
  const el = document.createElement("div");
  el.className = "modal-backdrop";
  el.innerHTML = `<div class="modal" role="dialog">${html}</div>`;
  root.appendChild(el);
  document.body.classList.add("no-scroll");
  const close = () => {
    el.remove();
    if (!root.children.length) document.body.classList.remove("no-scroll");
    onClose && onClose();
  };
  el.addEventListener("click", (e) => { if (e.target === el) close(); });
  $$("[data-close]", el).forEach((b) => b.addEventListener("click", close));
  return { el, close };
}

function loading(msg = "L'IA réfléchit…") {
  const el = document.createElement("div");
  el.className = "loading";
  el.innerHTML = `<div class="spinner"></div><p>${esc(msg)}</p>`;
  document.body.appendChild(el);
  return () => el.remove();
}

function confirmBox(msg) {
  return new Promise((resolve) => {
    const m = modal(`<p class="confirm-msg">${esc(msg)}</p>
      <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn danger" id="ok">Confirmer</button></div>`,
      { onClose: () => resolve(false) });
    $("#ok", m.el).onclick = () => { resolve(true); m.el.remove(); document.body.classList.remove("no-scroll"); };
  });
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("Copié ✔︎"); }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove(); toast("Copié ✔︎");
  }
}

async function saveRecipe(r) {
  r.updatedAt = Date.now();
  await db.put("recipes", r);
  const i = state.recipes.findIndex((x) => x.id === r.id);
  if (i >= 0) state.recipes[i] = r; else state.recipes.push(r);
  return r;
}

/* ------------------------------------------------------------------ */
/*  Mode copier-coller : marche avec n'importe quelle IA               */
/* ------------------------------------------------------------------ */

function manualAI({ system, prompt, image, title }) {
  const full = `${system}\n\n---\n\n${prompt}`;
  return new Promise((resolve, reject) => {
    let done = false;
    const m = modal(`
      <h2>${esc(title || "Demander à l'IA")}</h2>
      <p class="muted">Mode copier-coller : utilise l'IA que tu veux (ChatGPT, Claude, Gemini, Le Chat, Copilot…).</p>
      <ol class="manual-steps">
        <li><strong>Copie ce message</strong>${image ? " et <strong>joins ta photo</strong> dans l'IA" : ""} :
          <textarea class="prompt-box" readonly rows="6">${esc(full)}</textarea>
          <div class="row wrap">
            <button class="btn" id="cp">📋 Copier le message</button>
            ${image ? `<a class="btn ghost" id="dl-photo" href="${esc(safePhoto(image))}" download="photo-recette.jpg">⬇️ Photo</a>` : ""}
          </div>
          <div class="ai-links">
            Ouvrir :
            <a href="https://chatgpt.com/" target="_blank" rel="noopener">ChatGPT</a>
            <a href="https://claude.ai/new" target="_blank" rel="noopener">Claude</a>
            <a href="https://gemini.google.com/app" target="_blank" rel="noopener">Gemini</a>
            <a href="https://chat.mistral.ai/chat" target="_blank" rel="noopener">Le Chat</a>
            <a href="https://copilot.microsoft.com/" target="_blank" rel="noopener">Copilot</a>
          </div>
        </li>
        <li><strong>Colle sa réponse ici</strong> :
          <textarea id="answer" rows="6" placeholder="Colle la réponse complète de l'IA…"></textarea>
        </li>
      </ol>
      <div class="row end">
        <button class="btn ghost" data-close>Annuler</button>
        <button class="btn primary" id="ok">Valider</button>
      </div>`,
      { onClose: () => { if (!done) reject(new Error("Annulé")); } });
    $("#cp", m.el).onclick = () => copy(full);
    $("#ok", m.el).onclick = () => {
      const v = $("#answer", m.el).value.trim();
      if (!v) return toast("Colle d'abord la réponse de l'IA");
      done = true;
      m.close();
      resolve(v);
    };
  });
}

/** Lance une action IA qui renvoie une recette, l'enregistre et l'ouvre. */
async function runRecipeAction(req, { keep, asNew = true, extra = {} } = {}) {
  const isManual = aiSettings().provider === "manual";
  const stop = isManual ? () => {} : loading();
  try {
    const reply = await askAI(req);
    const data = parseRecipeReply(reply);
    const raw = { ...data, ...extra };
    const validated = validateRecipe(raw);
    const recipe = normalizeRecipe(validated, asNew ? { id: uid(), photo: validated.photo } : keep);
    if (asNew) recipe.id = uid();
    // Never let an AI response silently overwrite or add content.
    stop();
    if (!(await previewRecipe(recipe, asNew ? null : keep))) return;
    if (!asNew && keep) {
      // Preserve a recoverable original before any approved in-place AI edit.
      const snapshot = normalizeRecipe(keep, { ...keep, id: uid() });
      snapshot.title = keep.title + " (avant IA)";
      await saveRecipe(snapshot);
    }
    await saveRecipe(recipe);
    location.hash = `#/r/${encodeURIComponent(recipe.id)}`;
    toast(asNew ? "Recette créée ✨" : "Recette mise à jour ✨");
  } catch (e) {
    if (e.message !== "Annulé") showError(e);
  } finally { stop(); }
}

function previewRecipe(recipe, previous = null) {
  return new Promise(resolve => {
    const m = modal(`<h2>${previous ? "Vérifier les modifications" : "Vérifier la recette"}</h2>
      <p class="muted small">${previous ? "La recette actuelle ne change pas avant validation." : "Relis le résultat avant de l’ajouter."}</p>
      ${previous ? `<details><summary>Version actuelle</summary><p><strong>${esc(previous.title)}</strong></p><p>${esc(previous.description)}</p><ul>${previous.ingredients.map(i => `<li>${esc(ingredientText(i))}</li>`).join("")}</ul><ol>${previous.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol><p>${esc(previous.notes)}</p></details>` : ""}
      <h3>${esc(recipe.title)}</h3><p>${esc(recipe.description)}</p>
      <p class="small">${recipe.servings} personnes · ${minutes(recipe.prepTime)} + ${minutes(recipe.cookTime)}</p>
      <h4>Ingrédients</h4><ul>${recipe.ingredients.map(i => `<li>${esc(ingredientText(i))}</li>`).join("")}</ul>
      <h4>Étapes</h4><ol>${recipe.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol>
      <p>${esc(recipe.notes)}</p>
      <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="accept-preview">Enregistrer</button></div>`,
      { onClose: () => resolve(false) });
    $("#accept-preview", m.el).onclick = () => { resolve(true); m.close(); };
  });
}
async function setMeta(id, value) {
  const previous = state[id];
  state[id] = value;
  try { await db.put("meta", { id, value }); }
  catch (error) { if (state[id] === value) state[id] = previous; throw error; }
}

/** Lance une action IA qui renvoie du texte. */
async function runTextAction(req) {
  const isManual = aiSettings().provider === "manual";
  const stop = isManual ? () => {} : loading();
  try { return await askAI(req); }
  catch (e) { if (e.message !== "Annulé") showError(e); return null; }
  finally { stop(); }
}

function showError(e) {
  let msg = e.message || String(e);
  if (/Failed to fetch|Load failed|NetworkError/i.test(msg)) {
    msg = "Impossible de joindre le service d'IA (connexion, adresse incorrecte, ou service qui bloque les appels depuis un navigateur). Astuce : le mode copier-coller marche toujours.";
  } else if (e instanceof SyntaxError) {
    msg = "La réponse de l'IA n'était pas une recette au bon format. Réessaie, ou utilise un modèle plus puissant.";
  }
  modal(`<h2>Oups</h2><p>${esc(msg)}</p><div class="row end"><button class="btn" data-close>OK</button></div>`);
}

/* ------------------------------------------------------------------ */
/*  Liste des recettes                                                 */
/* ------------------------------------------------------------------ */

function renderList() {
  setTop("Mes recettes", {
    actions: `<a class="icon-btn accent" href="#/new" aria-label="Nouvelle recette">＋</a>`,
  });
  const cats = [...new Set(state.recipes.map((r) => r.category).filter(Boolean))].sort();
  const tags = [...new Set(state.recipes.flatMap((r) => r.tags))].sort();
  view.innerHTML = `
    ${state.cooking && state.recipes.some(x => x.id === state.cooking.recipeId) ? `<section class="block resume-cooking"><p>👩‍🍳 Cuisine en cours : <strong>${esc(state.recipes.find(x => x.id === state.cooking.recipeId).title)}</strong></p><button class="btn primary" id="resume-cook">Reprendre</button></section>` : ""}
    <div class="search">
      <input id="q" type="search" placeholder="Chercher une recette, un ingrédient, un tag…" value="${esc(state.filter.q)}" />
    </div>
    <div class="chips" id="chips">
      ${chip("all", "Toutes")}
      ${chip("fav", "❤️ Favoris")}
      ${chip("quick", "⏱️ < 30 min")}
      ${cats.map((c) => chip("cat:" + c, c)).join("")}
      ${tags.map((t) => chip("tag:" + t, "#" + t)).join("")}
    </div>
    <div id="grid" class="grid"></div>`;
  $("#resume-cook")?.addEventListener("click", () => {
    const r = state.recipes.find(x => x.id === state.cooking?.recipeId);
    if (r) cookMode(r, state.cooking.servings);
  });
  const q = $("#q");
  q.addEventListener("input", () => { state.filter.q = q.value; drawGrid(); });
  $$("#chips .chip").forEach((c) => c.addEventListener("click", () => {
    state.filter.cat = c.dataset.f;
    $$("#chips .chip").forEach((x) => x.classList.toggle("on", x === c));
    drawGrid();
  }));
  drawGrid();
}

function chip(f, label) {
  return `<button class="chip ${state.filter.cat === f ? "on" : ""}" data-f="${esc(f)}">${esc(label)}</button>`;
}

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function drawGrid() {
  const { q, cat } = state.filter;
  const words = norm(q).split(/\s+/).filter(Boolean);
  let list = state.recipes.filter((r) => {
    if (cat === "fav" && !r.favorite) return false;
    if (cat === "quick" && ((r.prepTime || 0) + (r.cookTime || 0) > 30 || !(r.prepTime || r.cookTime))) return false;
    if (cat.startsWith("cat:") && r.category !== cat.slice(4)) return false;
    if (cat.startsWith("tag:") && !r.tags.includes(cat.slice(4))) return false;
    if (!words.length) return true;
    const hay = norm([r.title, r.description, r.category, r.tags.join(" "), r.ingredients.map((i) => i.name).join(" ")].join(" "));
    return words.every((w) => hay.includes(w));
  });
  list.sort((a, b) => (b.favorite - a.favorite) || a.title.localeCompare(b.title, "fr"));
  const grid = $("#grid");
  if (!list.length) {
    grid.innerHTML = `<div class="empty">
      <p>${state.recipes.length ? "Aucune recette ne correspond." : "Ton livre est vide pour l'instant."}</p>
      <div class="row center wrap"><a class="btn primary" href="#/ia">✨ Créer avec l'IA</a><a class="btn" href="#/new">✍️ Écrire une recette</a></div>
    </div>`;
    return;
  }
  grid.innerHTML = list.map((r) => `
    <a class="card" href="#/r/${encodeURIComponent(r.id)}">
      <div class="card-img">${r.photo ? `<img src="${esc(safePhoto(r.photo))}" alt="" loading="lazy" />` : `<span>${esc(r.emoji || "🍽️")}</span>`}
        ${r.favorite ? `<span class="fav-badge">❤️</span>` : ""}</div>
      <div class="card-body">
        <h3>${esc(r.title)}</h3>
        <p class="muted small">${[r.category, minutes((r.prepTime || 0) + (r.cookTime || 0))].filter(Boolean).map(esc).join(" · ")}</p>
      </div>
    </a>`).join("");
}

/* ------------------------------------------------------------------ */
/*  Fiche recette                                                      */
/* ------------------------------------------------------------------ */

function renderRecipe(id) {
  const r = state.recipes.find((x) => x.id === id);
  if (!r) { location.hash = "#/"; return; }
  let servings = r.servings || 4;
  const checked = new Set();

  setTop(r.title, {
    back: "#/",
    actions: `<button class="icon-btn" id="fav" aria-label="Favori">${r.favorite ? "❤️" : "🤍"}</button>
              <a class="icon-btn" href="#/edit/${encodeURIComponent(r.id)}" aria-label="Modifier">✏️</a>`,
  });

  view.innerHTML = `
    <div class="hero">${r.photo ? `<img src="${esc(safePhoto(r.photo))}" alt="" />` : `<span>${esc(r.emoji || "🍽️")}</span>`}</div>
    <section class="recipe-head">
      <h2 class="title">${esc(r.title)}</h2>
      ${r.description ? `<p class="lead">${esc(r.description)}</p>` : ""}
      <div class="meta">
        ${r.prepTime ? `<span>🔪 ${minutes(r.prepTime)}</span>` : ""}
        ${r.cookTime ? `<span>🔥 ${minutes(r.cookTime)}</span>` : ""}
        ${r.difficulty ? `<span>📈 ${esc(r.difficulty)}</span>` : ""}
        ${r.category ? `<span>🏷️ ${esc(r.category)}</span>` : ""}
      </div>
      ${r.tags.length ? `<div class="tags">${r.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>` : ""}
      <div class="stars" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-n="${n}" class="${n <= r.rating ? "on" : ""}" aria-label="${n} étoiles">★</button>`).join("")}</div>
    </section>

    <div class="row wrap actions-bar">
      <button class="btn primary" id="cook">👩‍🍳 Mode cuisine</button>
      <button class="btn" id="share">📤 Partager</button>
    </div>

    <section class="block">
      <div class="block-head">
        <h3>Ingrédients</h3>
        <div class="stepper">
          <button id="minus" aria-label="Moins">−</button>
          <span id="serv"></span>
          <button id="plus" aria-label="Plus">＋</button>
        </div>
      </div>
      <ul class="ingredients" id="ings"></ul>
      <button class="btn small" id="to-cart">🛒 Ajouter aux courses</button>
    </section>

    <section class="block">
      <h3>Préparation</h3>
      <ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join("") || `<p class="muted">Aucune étape.</p>`}</ol>
    </section>

    ${r.notes ? `<section class="block"><h3>Notes</h3><div class="prose">${md(r.notes)}</div></section>` : ""}
    ${r.source ? `<p class="muted small source">Source : ${/^https?:\/\//.test(r.source) ? `<a href="${esc(r.source)}" target="_blank" rel="noopener">${esc(r.source)}</a>` : esc(r.source)}</p>` : ""}

    <section class="block" id="extras">
      ${r.extras.map((x, i) => `
        <details class="extra" ${i === r.extras.length - 1 ? "open" : ""}>
          <summary>${esc(x.title)}</summary>
          <div class="prose">${md(x.content)}</div>
          <button class="link danger small" data-del-extra="${i}">Retirer</button>
        </details>`).join("")}
    </section>

    <section class="block ai-block">
      <h3>✨ Enrichir avec l'IA <span class="muted small">· ${esc(aiLabel())}</span></h3>
      <div class="ai-grid">
        ${TEXT_ACTIONS.map((a) => `<button class="btn soft" data-text="${a.id}">${a.label}</button>`).join("")}
        <button class="btn soft" id="ask">💬 Poser une question</button>
      </div>
      <h4>Créer une version…</h4>
      <div class="chips">
        ${["végétarienne", "vegan", "sans gluten", "sans lactose", "plus légère", "express (moins de 20 min)", "pour enfants", "festive"]
          .map((h) => `<button class="chip" data-adapt="${esc(h)}">${esc(h)}</button>`).join("")}
        <button class="chip" id="adapt-free">autre…</button>
      </div>
      <button class="btn soft small" id="fix">🪄 Compléter et corriger la fiche</button>
    </section>

    <section class="block danger-zone row wrap">
      <button class="btn ghost small" id="dup">📄 Dupliquer</button>
      <button class="btn ghost small" id="json">⬇️ Exporter</button>
      <button class="btn ghost small danger" id="del">🗑️ Supprimer</button>
    </section>`;

  const drawIngs = () => {
    const f = servings / (r.servings || 4);
    $("#serv").textContent = `${servings} pers.`;
    $("#ings").innerHTML = r.ingredients.map((ing, i) => `
      <li class="${checked.has(i) ? "done" : ""}" data-i="${i}"><span class="check"></span>${esc(ingredientText(ing, f))}</li>`).join("");
    $$("#ings li").forEach((li) => li.addEventListener("click", () => {
      const i = +li.dataset.i;
      checked.has(i) ? checked.delete(i) : checked.add(i);
      li.classList.toggle("done");
    }));
  };
  drawIngs();
  $("#minus").onclick = () => { if (servings > 1) { servings--; drawIngs(); } };
  $("#plus").onclick = () => { servings++; drawIngs(); };

  $("#fav").onclick = async () => { r.favorite = !r.favorite; await saveRecipe(r); $("#fav").textContent = r.favorite ? "❤️" : "🤍"; };
  $$("#stars button").forEach((b) => b.onclick = async () => {
    const n = +b.dataset.n; r.rating = r.rating === n ? 0 : n; await saveRecipe(r);
    $$("#stars button").forEach((x) => x.classList.toggle("on", +x.dataset.n <= r.rating));
  });

  $("#to-cart").onclick = async () => {
    const f = servings / (r.servings || 4);
    const items = r.ingredients.map(ing => shoppingItem(ing, f, r.title, r.id));
    await db.putMany("shopping", items);
    state.shopping.push(...items);
    toast(`${items.length} ingrédients ajoutés aux courses 🛒`);
  };

  $("#cook").onclick = () => cookMode(r, servings);
  $("#share").onclick = () => shareRecipe(r, servings);

  $$("[data-text]").forEach((b) => b.onclick = async () => {
    const a = TEXT_ACTIONS.find((x) => x.id === b.dataset.text);
    const txt = await runTextAction(textAction(r, a.prompt));
    if (txt) await addExtra(r, a.label, txt);
  });
  $("#ask").onclick = () => {
    const m = modal(`<h2>💬 Question sur « ${esc(r.title)} »</h2>
      <textarea id="qq" rows="4" placeholder="Ex : je peux la préparer la veille ? par quoi remplacer la crème ?"></textarea>
      <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="go">Demander</button></div>`);
    $("#go", m.el).onclick = async () => {
      const q = $("#qq", m.el).value.trim(); if (!q) return;
      m.close();
      const txt = await runTextAction(textAction(r, q));
      if (txt) await addExtra(r, "💬 " + q, txt);
    };
  };
  $$("[data-adapt]").forEach((b) => b.onclick = () => runRecipeAction(RECIPE_ACTIONS.adapt(r, b.dataset.adapt), { extra: { source: `Adaptée de « ${r.title} »` } }));
  $("#adapt-free").onclick = () => {
    const m = modal(`<h2>Créer une version…</h2>
      <input id="how" placeholder="Ex : au Cookeo, sans four, pour 12 personnes, à l'italienne…" />
      <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="go">Créer</button></div>`);
    $("#go", m.el).onclick = () => { const h = $("#how", m.el).value.trim(); if (!h) return; m.close(); runRecipeAction(RECIPE_ACTIONS.adapt(r, h), { extra: { source: `Adaptée de « ${r.title} »` } }); };
  };
  $("#fix").onclick = () => runRecipeAction(RECIPE_ACTIONS.fix(r), { asNew: false, keep: r });

  $$("[data-del-extra]").forEach((b) => b.onclick = async () => {
    r.extras.splice(+b.dataset.delExtra, 1); await saveRecipe(r); render();
  });

  $("#dup").onclick = async () => {
    const copyR = normalizeRecipe({ ...r, id: uid(), title: r.title + " (copie)" }, { photo: r.photo, extras: [...r.extras] });
    await saveRecipe(copyR);
    location.hash = `#/edit/${encodeURIComponent(copyR.id)}`;
  };
  $("#json").onclick = () => download(`${slug(r.title)}.json`, JSON.stringify(exportable([r]), null, 2));
  $("#del").onclick = async () => {
    if (!(await confirmBox(`Supprimer « ${r.title} » ?`))) return;
    await db.del("recipes", r.id);
    await setMeta("plan", state.plan.filter(slot => slot.recipeId !== r.id));
    if (state.cooking?.recipeId === r.id) await setMeta("cooking", null);
    state.recipes = state.recipes.filter((x) => x.id !== r.id);
    location.hash = "#/";
    toast("Recette supprimée");
  };
}

async function addExtra(r, title, content) {
  r.extras.push({ title, content, at: Date.now() });
  await saveRecipe(r);
  render();
  setTimeout(() => $("#extras details:last-of-type")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
}

const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "recette";

function recipeToPlainText(r, servings = r.servings) {
  const f = servings / (r.servings || 4);
  return `${r.emoji ? r.emoji + " " : ""}${r.title}
${r.description ? r.description + "\n" : ""}
Pour ${servings} personnes${r.prepTime ? " · Préparation " + minutes(r.prepTime) : ""}${r.cookTime ? " · Cuisson " + minutes(r.cookTime) : ""}

INGRÉDIENTS
${r.ingredients.map((i) => "• " + ingredientText(i, f)).join("\n")}

PRÉPARATION
${r.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
${r.notes ? "\nNOTES\n" + r.notes : ""}`;
}

async function shareRecipe(r, servings) {
  const text = recipeToPlainText(r, servings);
  if (navigator.share) {
    try { await navigator.share({ title: r.title, text }); } catch {}
  } else copy(text);
}

/* ------------------------------------------------------------------ */
/*  Mode cuisine : grand texte, écran allumé, minuteurs                */
/* ------------------------------------------------------------------ */

async function cookMode(r, servings) {
  warmAudio();
  if (state.cooking && state.cooking.recipeId !== r.id && !(await confirmBox("Une autre recette est en cours. Commencer celle-ci et remplacer la session ?"))) return;
  const session = normalizeCooking(state.cooking?.recipeId === r.id ? state.cooking : { servings }, r);
  let i = session.index, wake = null, closed = false;
  const timers = session.timers, checked = new Set(session.checked);
  async function keepAwake() {
    if (!closed && document.visibilityState === "visible" && (!wake || wake.released)) {
      try { wake = await navigator.wakeLock?.request("screen"); } catch {}
    }
  }
  const f = session.servings / (r.servings || 4);
  const el = document.createElement("div");
  el.className = "cook";
  document.body.appendChild(el);
  document.body.classList.add("no-scroll");
  const save = () => setMeta("cooking", { ...session, index: i, checked: [...checked], timers: timers.map(t => ({ ...t })) }).catch(showError);
  await save(); await keepAwake();
  document.addEventListener("visibilitychange", keepAwake);
  const stepsAll = [{ ings: true }, ...r.steps.map(text => ({ text }))];
  const draw = () => {
    const s = stepsAll[i];
    const timerMin = durationMinutes(s.text);
    el.innerHTML = `
      <div class="cook-top">
        <button class="icon-btn" id="x" aria-label="Mettre en pause">✕</button>
        <span>${i === 0 ? "Ingrédients" : `Étape ${i} / ${r.steps.length}`}</span>
        <span class="timers" id="timers"></span>
      </div>
      <div class="cook-progress"><div style="width:${(i / Math.max(1, stepsAll.length - 1)) * 100}%"></div></div>
      <div class="cook-body">
        ${s.ings
          ? `<h2>${esc(r.title)}</h2><p class="muted">Pour ${session.servings} personnes — prépare tout avant de commencer :</p>
             <ul class="ingredients big">${r.ingredients.map((ing, index) => `<li data-index="${index}" class="${checked.has(index) ? "done" : ""}"><span class="check"></span>${esc(ingredientText(ing, f))}</li>`).join("")}</ul>`
          : `<p class="cook-step">${esc(s.text)}</p>
              ${timerMin ? `<button class="btn primary" id="timer">⏲️ Lancer un minuteur de ${minutes(timerMin)}</button>` : ""}`}
        <p class="muted small">Tu peux reprendre plus tard. Garde l’appli ouverte pour entendre les alarmes à l’heure.</p>
      </div>
      <div class="cook-nav">
        <button class="btn" id="prev" ${i === 0 ? "disabled" : ""}>‹ Précédent</button>
        ${i < stepsAll.length - 1 ? `<button class="btn primary" id="next">Suivant ›</button>` : `<button class="btn primary" id="end">Terminé 🎉</button>`}
      </div>`;
    $$(".ingredients li", el).forEach(li => li.onclick = () => {
      const index = Number(li.dataset.index);
      checked.has(index) ? checked.delete(index) : checked.add(index);
      li.classList.toggle("done"); save();
    });
    $("#x", el).onclick = () => close(false);
    $("#prev", el).onclick = () => { i--; save(); draw(); };
    $("#next", el) && ($("#next", el).onclick = () => { i++; save(); draw(); });
    $("#end", el) && ($("#end", el).onclick = () => close(true));
    $("#timer", el) && ($("#timer", el).onclick = () => {
      warmAudio();
      timers.push({ end: Date.now() + timerMin * 60000, label: `É${i}`, rang: false });
      save(); drawTimers(); toast(`Minuteur lancé : ${minutes(timerMin)}`);
    });
    drawTimers();
  };
  function drawTimers() {
    const box = $("#timers", el); if (!box) return;
    box.innerHTML = timers.map((t, n) => {
      const left = Math.max(0, Math.ceil((t.end - Date.now()) / 1000));
      return `<button class="timer ${left === 0 ? "ring" : ""}" data-timer="${n}" aria-label="Retirer minuteur">⏲️ ${esc(t.label)} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} ×</button>`;
    }).join("");
    $$("[data-timer]", box).forEach(button => button.onclick = () => { timers.splice(+button.dataset.timer, 1); save(); drawTimers(); });
  }
  function tickTimers() {
    let changed = false;
    timers.forEach(t => {
      if (!t.rang && Date.now() >= t.end) {
        t.rang = true; changed = true; beep(); navigator.vibrate?.([300, 100, 300]); toast(`⏰ Minuteur ${t.label} terminé !`);
      }
    });
    if (changed) save();
    drawTimers();
  }
  const tick = setInterval(tickTimers, 1000);
  async function close(finished) {
    if (finished && timers.some(t => t.end > Date.now()) && !(await confirmBox("Des minuteurs sont encore actifs. Terminer quand même ?"))) return;
    closed = true; clearInterval(tick); document.removeEventListener("visibilitychange", keepAwake);
    wake?.release?.();
    if (finished) await setMeta("cooking", null); else await save();
    el.remove(); document.body.classList.remove("no-scroll"); render();
  }
  draw(); tickTimers();
}

let audioContext;
function warmAudio() {
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  } catch {}
}
function beep() {
  try {
    warmAudio();
    const ctx = audioContext; if (!ctx || ctx.state !== "running") return;
    [0, 0.4, 0.8].forEach(t => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.3, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    });
  } catch {}
}

/* ------------------------------------------------------------------ */
/*  Édition                                                            */
/* ------------------------------------------------------------------ */

function renderEdit(id) {
  const existing = id ? state.recipes.find((x) => x.id === id) : null;
  if (id && !existing) { location.hash = "#/"; return; }
  const r = existing || normalizeRecipe({ title: "" });
  let photo = r.photo;
  setTop(existing ? "Modifier" : "Nouvelle recette", { back: existing ? `#/r/${encodeURIComponent(r.id)}` : "#/" });
  view.innerHTML = `
    <form id="f" class="form">
      <label class="photo-pick" id="photo-pick">
        <input type="file" accept="image/*" id="photo" hidden />
        <div id="photo-prev">${photo ? `<img src="${esc(safePhoto(photo))}" alt="" />` : `<span>📷<br/><small>Ajouter une photo</small></span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link danger small" id="rm-photo">Retirer la photo</button>` : ""}
      <div class="row">
        <label class="field emoji-field">Emoji<input name="emoji" value="${esc(r.emoji)}" maxlength="4" placeholder="🍲" /></label>
        <label class="field grow">Titre *<input name="title" required value="${esc(r.title)}" placeholder="Ex : Tarte aux pommes de mamie" /></label>
      </div>
      <label class="field">Description<input name="description" value="${esc(r.description)}" placeholder="Une phrase qui donne envie" /></label>
      <div class="row">
        <label class="field">Portions<input name="servings" type="number" min="1" inputmode="numeric" value="${esc(r.servings)}" /></label>
        <label class="field">Prépa (min)<input name="prepTime" type="number" min="0" inputmode="numeric" value="${esc(r.prepTime || "")}" /></label>
        <label class="field">Cuisson (min)<input name="cookTime" type="number" min="0" inputmode="numeric" value="${esc(r.cookTime || "")}" /></label>
      </div>
      <div class="row">
        <label class="field grow">Catégorie
          <input name="category" list="cats" value="${esc(r.category)}" placeholder="Plat, Dessert…" />
          <datalist id="cats">${CATEGORIES.map((c) => `<option value="${c}">`).join("")}</datalist>
        </label>
        <label class="field grow">Difficulté
          <select name="difficulty">${["", "facile", "moyen", "difficile"].map((d) => `<option ${r.difficulty === d ? "selected" : ""} value="${d}">${d || "—"}</option>`).join("")}</select>
        </label>
      </div>
      <label class="field">Tags <small class="muted">(séparés par des virgules)</small><input name="tags" value="${esc(r.tags.join(", "))}" placeholder="végétarien, rapide, hiver" /></label>
      <label class="field">Ingrédients <small class="muted">(un par ligne : « 200 g farine »)</small>
        <textarea name="ingredients" rows="8" placeholder="250 g farine&#10;3 oeufs&#10;1 pincée de sel">${esc(ingredientsToEditText(r.ingredients))}</textarea></label>
      <label class="field">Étapes <small class="muted">(une par ligne)</small>
        <textarea name="steps" rows="8" placeholder="Préchauffer le four à 180 °C.&#10;Mélanger…">${esc(r.steps.join("\n"))}</textarea></label>
      <label class="field">Notes<textarea name="notes" rows="3" placeholder="Astuces, souvenirs, conservation…">${esc(r.notes)}</textarea></label>
      <label class="field">Source<input name="source" value="${esc(r.source)}" placeholder="Lien, livre, mamie…" /></label>
      <div class="row end sticky-actions">
        <a class="btn ghost" href="${existing ? `#/r/${encodeURIComponent(r.id)}` : "#/"}">Annuler</a>
        <button class="btn primary" type="submit">Enregistrer</button>
      </div>
    </form>`;

  $("#photo").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { photo = await compressImage(file); } catch (e) { showError(e); return; }
    $("#photo-prev").innerHTML = `<img src="${esc(safePhoto(photo))}" alt="" />`;
  };
  $("#rm-photo") && ($("#rm-photo").onclick = () => { photo = ""; $("#photo-prev").innerHTML = `<span>📷<br/><small>Ajouter une photo</small></span>`; });

  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const recipe = normalizeRecipe(
      { ...d, ingredients: existing && d.ingredients === ingredientsToEditText(r.ingredients) ? r.ingredients : d.ingredients.split("\n").map(parseIngredient).filter(Boolean), steps: d.steps.split("\n") },
      { id: r.id, photo, favorite: r.favorite, rating: r.rating, extras: r.extras, createdAt: r.createdAt },
    );
    await saveRecipe(recipe);
    location.hash = `#/r/${encodeURIComponent(recipe.id)}`;
    toast("Enregistré ✔︎");
  };
}

/* ------------------------------------------------------------------ */
/*  Créer avec l'IA                                                    */
/* ------------------------------------------------------------------ */

function renderAI() {
  setTop("Créer avec l'IA");
  view.innerHTML = `
    <p class="ai-status">IA utilisée : <strong>${esc(aiLabel())}</strong> · <a href="#/reglages">changer</a></p>

    <section class="block">
      <h3>💡 Une idée, une envie, le fond du frigo</h3>
      <textarea id="idea" rows="3" placeholder="Ex : un dessert au chocolat sans four · j'ai 2 courgettes, de la feta et des oeufs · un plat réconfortant pour 6"></textarea>
      <button class="btn primary" id="go-idea">✨ Inventer la recette</button>
    </section>

    <section class="block">
      <h3>📋 Importer une recette en texte</h3>
      <p class="muted small">Colle une recette d'un site, d'un SMS, de tes notes… L'IA la range proprement.</p>
      <textarea id="txt" rows="4" placeholder="Colle le texte ici…"></textarea>
      <button class="btn" id="go-txt">Mettre en forme</button>
    </section>

    <section class="block">
      <h3>📸 Depuis une photo</h3>
      <p class="muted small">Une page de livre, une fiche manuscrite, ou un plat pris en photo.</p>
      <label class="btn">📷 Prendre / choisir une photo<input type="file" accept="image/*" id="pic" hidden /></label>
    </section>

    <section class="block">
      <h3>🗓️ Menu de la semaine</h3>
      <p class="muted small">L'IA compose un menu à partir de tes recettes.</p>
      <input id="wish" placeholder="Contraintes (facultatif) : rapide le soir, 1 poisson, pas de porc…" />
      <div class="row wrap"><button class="btn" id="go-plan">Composer des idées</button><button class="btn primary" id="plan-save-ai">Créer un menu sauvegardable</button></div>
      <div id="plan"></div>
    </section>

    <section class="block">
      <h3>📥 Importer un fichier de recettes</h3>
      <p class="muted small">Un fichier .json créé par l'appli, ou généré par n'importe quelle IA au format de l'appli (voir Réglages).</p>
      <label class="btn">Choisir un fichier<input type="file" accept=".json,application/json" id="file" hidden /></label>
    </section>`;

  $("#go-idea").onclick = () => { const v = $("#idea").value.trim(); if (!v) return toast("Décris ton envie 🙂"); runRecipeAction(RECIPE_ACTIONS.idea(v)); };
  $("#go-txt").onclick = () => { const v = $("#txt").value.trim(); if (!v) return toast("Colle une recette"); runRecipeAction(RECIPE_ACTIONS.import(v)); };
  $("#pic").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const img = await compressImage(file, 1568, 0.85);
      const keepPhoto = await confirmPhoto(img);
      runRecipeAction({ ...RECIPE_ACTIONS.photo(), image: img }, { extra: keepPhoto ? { photo: await compressImage(file) } : {} });
    } catch (e) { showError(e); }
  };
  $("#go-plan").onclick = async () => {
    const txt = await runTextAction(planAction(state.recipes, $("#wish").value.trim()));
    if (txt) {
      $("#plan").innerHTML = `<div class="prose plan">${md(txt)}</div><button class="btn small" id="cp-plan">📋 Copier</button>`;
      $("#cp-plan").onclick = () => copy(txt);
    }
  };
  $("#plan-save-ai").onclick = async () => {
    if (!state.recipes.length) return toast("Ajoute d’abord des recettes à ton livre.");
    const first = monday(), dates = Array.from({ length: 7 }, (_, i) => inDays(first, i));
    const reply = await runTextAction(planStructuredAction(state.recipes, dates, $("#wish").value.trim()));
    if (!reply) return;
    try {
      const proposed = validatePlanReply(extractJson(reply), state.recipes, dates);
      const accept = await new Promise(resolve => {
        const m = modal(`<h2>Vérifier le menu proposé</h2><p class="muted small">Les créneaux proposés remplaceront les repas existants à ces dates uniquement après validation.</p>
          <ul>${proposed.map(slot => `<li><strong>${esc(slot.date)} · ${esc(slot.meal)}</strong> : ${esc(state.recipes.find(r => r.id === slot.recipeId).title)} (${slot.servings} pers.)</li>`).join("")}</ul>
          <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="confirm-menu">Enregistrer le menu</button></div>`, { onClose: () => resolve(false) });
        $("#confirm-menu", m.el).onclick = () => { resolve(true); m.close(); };
      });
      if (!accept) return;
      const ids = new Set(proposed.map(x => x.id));
      await setMeta("plan", [...state.plan.filter(x => !ids.has(x.id)), ...proposed]);
      location.hash = "#/menu"; render();
      toast("Menu enregistré ✓");
    } catch (e) { showError(e); }
  };
  $("#file").onchange = (e) => importFile(e.target.files[0]);
}

async function receiveSharedRecipe() {
  const u = new URL(location.href), id = u.searchParams.get("share");
  if (!id || !/^[a-z0-9]+$/i.test(id)) return;
  const cache = await caches.open("mes-recettes-share-inbox");
  const request = new URL("share-inbox/" + id, new URL("./", location.href));
  const result = await cache.match(request);
  if (!result) return;
  const body = await result.text();
  u.searchParams.delete("share"); u.hash = "#/ia";
  history.replaceState(null, "", u);
  renderAI();
  $("#txt").value = body;
  $("#txt").focus();
  toast("Partage reçu : relis le texte, puis importe la recette.");
  // Once copied into the composer, no persistent inbox item is needed.
  await cache.delete(request);
}

function confirmPhoto(img) {
  return new Promise((resolve) => {
    const m = modal(`<img src="${esc(safePhoto(img))}" class="preview" alt="" />
      <p>Garder cette photo comme illustration de la recette ?</p>
      <div class="row end"><button class="btn ghost" id="no">Non (page de livre…)</button><button class="btn primary" id="yes">Oui</button></div>`,
      { onClose: () => resolve(false) });
    $("#no", m.el).onclick = () => { m.close(); };
    $("#yes", m.el).onclick = () => { resolve(true); m.close(); };
  });
}

async function importFile(file) {
  if (!file) return;
  try {
    if (file.size > 80 * 1024 * 1024) throw new Error("Fichier trop volumineux (80 Mo maximum).");
    const data = JSON.parse(await file.text());
    const initial = prepareRestore(state, data);
    const choice = await new Promise(resolve => {
      const m = modal(`<h2>Vérifier l’import</h2>
        <p>${initial.added} nouvelle(s) recette(s), ${initial.duplicates} déjà présente(s).</p>
        <p>${initial.full ? "Cette sauvegarde contient aussi les courses, menus, le frigo et la cuisine en cours." : "Les autres données ne seront pas modifiées."}</p>
        <label><input id="overwrite" type="checkbox" /> Remplacer les recettes et autres entrées dont l’identifiant existe déjà</label>
        ${initial.full ? `<p><label><input id="exact" type="checkbox" /> Restauration intégrale : remplacer les données locales par celles de ce fichier (les ajouts locaux seront effacés)</label></p>` : ""}
        <div class="row end"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="restore-confirm">Valider l’import</button></div>`, { onClose: () => resolve(null) });
      $("#restore-confirm", m.el).onclick = () => { resolve({ overwrite: $("#overwrite", m.el).checked, exact: Boolean($("#exact", m.el)?.checked) }); m.close(); };
    });
    if (!choice) return;
    const source = choice.exact ? { recipes: [], shopping: [], plan: [], pantry: [], cooking: null } : state;
    const prepared = prepareRestore(source, data, { overwrite: choice.exact || choice.overwrite });
    if (choice.exact && !(await confirmBox("Confirmer la restauration intégrale ? Les données locales absentes du fichier seront supprimées."))) return;
    await db.replaceData(prepared.data);
    Object.assign(state, prepared.data);
    toast(`${prepared.added} ajoutée(s), ${prepared.updated} mise(s) à jour, ${prepared.duplicates} doublon(s) ignoré(s).`);
    location.hash = "#/"; render();
  } catch (e) { showError(new Error("Import impossible : " + e.message)); }
}

const exportable = list => ({ app: "mes-recettes", version: 1, exportedAt: new Date().toISOString(), recipes: list });

/* ------------------------------------------------------------------ */
/*  Liste de courses                                                   */
/* ------------------------------------------------------------------ */

function renderShopping() {
  setTop("Courses", { actions: `<button class="icon-btn" id="share-list" aria-label="Partager">📤</button>` });
  const rows = aggregateShopping(state.shopping);
  const groups = new Map();
  rows.forEach(row => {
    const key = row.done ? "✅ Déjà pris" : row.aisle;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  view.innerHTML = `
    <form id="add" class="row add-item">
      <input id="item" placeholder="Ajouter un article (ex. : 300 g farine)…" required autocomplete="off" />
      <button class="btn primary">＋</button>
    </form>
    <p class="muted small">Quantités compatibles regroupées par rayon ; les articles sans quantité ou aux unités différentes restent séparés.</p>
    ${rows.length ? "" : `<div class="empty"><p>Ta liste est vide.</p><p class="muted small">Ajoute des ingrédients depuis une recette ou ton menu.</p></div>`}
    ${[...groups.entries()].map(([g, items]) => `<section class="block">
      <h3>${esc(g)}</h3><ul class="shopping">${items.map(row => {
        const index = rows.indexOf(row);
        return `<li class="${row.done ? "done" : ""}"><button type="button" class="shopping-check" data-row="${index}" aria-pressed="${row.done}"><span class="check"></span><span class="txt">${esc(row.text)}${row.recipes.length ? `<small class="muted sources">${esc(row.recipes.join(", "))}</small>` : ""}</span></button><button class="x" data-rm="${index}" aria-label="Retirer ${esc(row.text)}">✕</button></li>`;
      }).join("")}</ul></section>`).join("")}
    ${rows.length ? `<div class="row wrap center">
      <button class="btn" id="clear-done">Retirer les articles cochés</button>
      <button class="btn ghost danger" id="clear-all">Tout vider</button></div>` : ""}`;
  $("#add").onsubmit = async e => {
    e.preventDefault();
    const v = $("#item").value.trim(); if (!v) return;
    const parsed = parseIngredient(v);
    if (!parsed?.name) return toast("Ajoute le nom de l’article.");
    const it = shoppingItem(parsed);
    await db.put("shopping", it); state.shopping.push(it); renderShopping(); $("#item").focus();
  };
  $$("[data-row]").forEach(b => b.onclick = async () => {
    const row = rows[+b.dataset.row];
    const changed = state.shopping.filter(x => row.ids.includes(x.id)).map(x => ({ ...x, done: !row.done }));
    await db.putMany("shopping", changed);
    const map = new Map(changed.map(x => [x.id, x]));
    state.shopping = state.shopping.map(x => map.get(x.id) || x);
    renderShopping();
  });
  $$("[data-rm]").forEach(b => b.onclick = async () => {
    const row = rows[+b.dataset.rm];
    if (row.ids.length > 1 && !(await confirmBox("Retirer tous les ingrédients regroupés dans cet article ?"))) return;
    for (const id of row.ids) await db.del("shopping", id);
    state.shopping = state.shopping.filter(x => !row.ids.includes(x.id)); renderShopping();
  });
  $("#clear-done") && ($("#clear-done").onclick = async () => {
    for (const it of state.shopping.filter(x => x.done)) await db.del("shopping", it.id);
    state.shopping = state.shopping.filter(x => !x.done); renderShopping();
  });
  $("#clear-all") && ($("#clear-all").onclick = async () => {
    if (!(await confirmBox("Vider toute la liste de courses ?"))) return;
    await db.clear("shopping"); state.shopping = []; renderShopping();
  });
  $("#share-list").onclick = async () => {
    const text = [...groups].filter(([g]) => g !== "✅ Déjà pris").map(([g, items]) => g + "\n" + items.map(x => "• " + x.text).join("\n")).join("\n\n");
    if (navigator.share) { try { await navigator.share({ title: "Liste de courses", text }); } catch {} } else copy(text);
  };
}

// A saved calendar is independent of AI suggestions and works offline.
let weekOffset = 0;
const monday = () => { const today = new Date(); return inDays(localDate(today), -(today.getDay() || 7) + 1 + weekOffset * 7); };
function renderMenu() {
  setTop("Mon menu");
  const first = monday(), last = inDays(first, 6);
  const dates = Array.from({ length: 7 }, (_, i) => inDays(first, i));
  const recipes = [...state.recipes].sort((a, b) => a.title.localeCompare(b.title, "fr"));
  const label = date => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "short" }).format(new Date(date + "T12:00:00"));
  view.innerHTML = `<section class="block">
      <div class="row between"><button class="btn" id="prev-week" aria-label="Semaine précédente">‹</button><strong>${esc(label(first))} – ${esc(label(last))}</strong><button class="btn" id="next-week" aria-label="Semaine suivante">›</button></div>
      <div class="row wrap"><button class="btn small" id="today-week">Cette semaine</button><button class="btn primary" id="week-shopping">🛒 Courses de la semaine</button></div>
      <p class="muted small">Choisis les repas et les portions. Tes menus sont enregistrés automatiquement.</p>
    </section>
    ${dates.map(date => `<section class="block meal-day"><h3>${esc(label(date))}</h3>
      ${["midi", "soir"].map(meal => {
        const slot = state.plan.find(x => x.date === date && x.meal === meal);
        const r = recipes.find(x => x.id === slot?.recipeId);
        return `<div class="meal-row" data-date="${date}" data-meal="${meal}">
          <label class="field grow">${meal === "midi" ? "Déjeuner" : "Dîner"}
            <select class="meal-recipe"><option value="">— Aucun repas —</option>${recipes.map(item => `<option value="${esc(item.id)}" ${r?.id === item.id ? "selected" : ""}>${esc(item.title)}</option>`).join("")}</select></label>
          <label class="field portions">Pers.<input class="meal-servings" type="number" min="1" max="100" step="1" ${r ? "" : "disabled"} value="${esc(slot?.servings || 4)}" /></label>
          ${r ? `<a class="btn small" href="#/r/${encodeURIComponent(r.id)}" aria-label="Ouvrir la recette">📖</a>` : ""}
        </div>`;
      }).join("")}</section>`).join("")}`;
  $("#prev-week").onclick = () => { weekOffset--; renderMenu(); };
  $("#next-week").onclick = () => { weekOffset++; renderMenu(); };
  $("#today-week").onclick = () => { weekOffset = 0; renderMenu(); };
  $$(".meal-row").forEach(row => {
    const select = $(".meal-recipe", row), input = $(".meal-servings", row);
    const persist = async changedRecipe => {
      const r = recipes.find(x => x.id === select.value);
      const id = row.dataset.date + ":" + row.dataset.meal;
      const updated = state.plan.filter(x => x.id !== id);
      if (r) updated.push({ id, date: row.dataset.date, meal: row.dataset.meal, recipeId: r.id, servings: Math.max(1, Math.min(100, Math.round(changedRecipe ? r.servings : Number(input.value) || r.servings))) });
      await setMeta("plan", updated); renderMenu();
    };
    select.onchange = () => persist(true).catch(showError);
    input.onchange = () => persist(false).catch(showError);
  });
  $("#week-shopping").onclick = async () => {
    const slots = state.plan.filter(x => dates.includes(x.date));
    const generated = planShopping(slots, state.recipes);
    const isWeek = x => dates.some(d => x.planSlot?.startsWith(d + ":"));
    const previous = state.shopping.filter(isWeek);
    if (!generated.length && !previous.length) return toast("Choisis d’abord les repas de la semaine.");
    if (previous.length && !(await confirmBox("Actualiser les courses générées de cette semaine ? Les articles ajoutés manuellement sont conservés."))) return;
    const current = new Map(previous.map(x => [x.id, x]));
    for (const x of generated) {
      const old = current.get(x.id);
      if (old?.text === x.text) x.done = old.done;
    }
    const next = [...state.shopping.filter(x => !isWeek(x)), ...generated];
    await db.replaceShopping(next); state.shopping = next;
    toast("Courses du menu mises à jour 🛒"); location.hash = "#/courses";
  };
}

function renderPantry() {
  setTop("Mon frigo");
  view.innerHTML = `<section class="block">
    <h3>Ce que j’ai déjà</h3><p class="muted small">Écris un ingrédient par ligne, même les produits du placard. La recherche fonctionne hors connexion, sans IA.</p>
    <textarea id="pantry" rows="7" placeholder="Courgette&#10;Œufs&#10;Pâtes&#10;Crème">${esc(state.pantry.join("\n"))}</textarea>
    <button class="btn primary" id="save-pantry">Enregistrer et trouver des recettes</button>
    <p class="muted small">Le calcul compare les noms des ingrédients (sans vérifier les quantités disponibles). Les ingrédients manquants restent indiqués.</p>
  </section><div id="pantry-results"></div>`;
  function show() {
    const matches = pantryMatches(state.recipes, state.pantry);
    $("#pantry-results").innerHTML = matches.length ? matches.map(({ recipe: r, missing, score }) => `<section class="block">
      <h3><a href="#/r/${encodeURIComponent(r.id)}">${esc(r.title)}</a></h3>
      <p>${score === 1 ? "✅ Tous les ingrédients repérés" : `${r.ingredients.length - missing.length} / ${r.ingredients.length} ingrédients repérés`}</p>
      ${missing.length ? `<p class="muted small">Manque : ${esc(missing.map(x => x.name).join(", "))}</p><button class="btn small" data-missing="${esc(r.id)}">🛒 Ajouter les ingrédients manquants</button>` : ""}
      </section>`).join("") : `<div class="empty">${state.pantry.length ? "Aucune recette repérée. Essaye des noms proches de ceux de tes recettes." : "Ajoute les ingrédients de ton frigo ci-dessus."}</div>`;
    $$("[data-missing]").forEach(b => b.onclick = async () => {
      const row = matches.find(x => x.recipe.id === b.dataset.missing);
      if (!row) return;
      const items = row.missing.map(ing => shoppingItem(ing, 1, row.recipe.title, row.recipe.id));
      await db.putMany("shopping", items); state.shopping.push(...items); toast("Ingrédients manquants ajoutés 🛒");
    });
  }
  $("#save-pantry").onclick = async () => {
    const values = [...new Set($("#pantry").value.split("\n").map(v => v.trim()).filter(Boolean))];
    await setMeta("pantry", values); show(); toast("Frigo enregistré.");
  };
  show();
}

/* ------------------------------------------------------------------ */
/*  Réglages                                                           */
/* ------------------------------------------------------------------ */

function renderSettings() {
  setTop("Réglages");
  let s = aiSettings();
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  view.innerHTML = `
    ${!standalone ? `<section class="block install">
      <h3>📱 Installer sur ${isIOS ? "ton iPhone" : "ton téléphone"}</h3>
      ${installPrompt ? `<button class="btn primary" id="install">📲 Installer l'appli</button>` : ""}
      ${isIOS ? `<ol class="small">
        <li>Ouvre cette page dans <strong>Safari</strong>.</li>
        <li>Touche le bouton <strong>Partager</strong> <span class="kbd">⬆︎</span>.</li>
        <li>Choisis <strong>« Sur l'écran d'accueil »</strong>, puis <strong>Ajouter</strong>.</li>
      </ol>` : `<p class="small"><strong>Android (Samsung Galaxy…)</strong></p>
      <ul class="small">
        <li><strong>Chrome</strong> : menu <span class="kbd">⋮</span> → <strong>« Ajouter à l'écran d'accueil »</strong> (ou « Installer l'application ») → <strong>Installer</strong>.</li>
        <li><strong>Samsung Internet</strong> : menu <span class="kbd">≡</span> → <strong>« Ajouter la page à »</strong> → <strong>« Écran d'accueil »</strong>.</li>
      </ul>`}
      <p class="muted small">L'appli s'ouvre alors en plein écran, comme une vraie appli, et marche hors ligne.</p>
    </section>` : ""}

    <section class="block">
      <h3>🤖 Mon IA</h3>
      <label class="field">Service
        <select id="provider">${Object.entries(PROVIDERS).map(([k, v]) => `<option value="${k}" ${s.provider === k ? "selected" : ""}>${v}</option>`).join("")}</select>
      </label>
      <div id="provider-cfg"></div>
      <p class="muted small">🔒 Ta clé est gardée uniquement en mémoire pendant cette session et n’est envoyée qu’au service choisi. Elle n’est pas incluse dans les sauvegardes. Chaque service facture l'usage de sa clé API (souvent quelques centimes par recette).</p>
      <div class="row wrap"><button class="btn" id="test">Tester la connexion</button><button class="btn ghost" id="forget-keys">Oublier les clés</button></div>
    </section>

    <section class="block">
      <h3>🧩 Format de recette pour les IA</h3>
      <p class="muted small">Demande à n'importe quelle IA de t'écrire des recettes dans ce format JSON, enregistre sa réponse dans un fichier .json, puis importe-le (onglet ✨). Plusieurs recettes : un tableau <code>[ {…}, {…} ]</code>.</p>
      <pre class="code">${esc(RECIPE_FORMAT)}</pre>
      <button class="btn small" id="cp-format">📋 Copier une consigne pour l'IA</button>
    </section>

    <section class="block">
      <h3>💾 Mes données</h3>
      <p class="muted small">${state.recipes.length} recette(s). Les recettes, courses, menus, frigo et la cuisine en cours sont stockés sur cet appareil. Exporte régulièrement pour garder une sauvegarde complète.</p>
      <div class="row wrap">
        <button class="btn" id="export">⬇️ Exporter tout (.json)</button>
        <label class="btn">⬆️ Importer<input type="file" accept=".json,application/json" id="import" hidden /></label>
        <button class="btn ghost danger" id="wipe">Tout effacer</button>
      </div>
    </section>
    <p class="muted small center">Mes Recettes · fonctionne hors ligne · aucune donnée envoyée sans ton action</p>`;

  const draw = () => {
    s = aiSettings();
    const p = $("#provider").value;
    const box = $("#provider-cfg");
    if (p === "manual") {
      box.innerHTML = `<p class="small">Aucune clé nécessaire : à chaque demande, l'appli prépare un message à copier dans ton IA préférée (ChatGPT, Claude, Gemini, Le Chat…), puis tu colles sa réponse. C'est gratuit avec les versions gratuites de ces IA.</p>`;
    } else if (p === "anthropic") {
      box.innerHTML = `
        <label class="field">Clé API Claude <a class="small" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">obtenir une clé</a>
          <input id="key" type="password" autocomplete="off" value="${esc(s.anthropic.key)}" placeholder="sk-ant-…" /></label>
        <label class="field">Modèle <input id="model" value="${esc(s.anthropic.model)}" list="claude-models" />
          <datalist id="claude-models"><option value="claude-opus-5-5"><option value="claude-sonnet-5-5"><option value="claude-haiku-5-5"></datalist></label>
        <p class="muted small">Opus = le plus doué · Sonnet = équilibré · Haiku = le plus rapide et économique.</p>`;
    } else if (p === "gemini") {
      box.innerHTML = `
        <label class="field">Clé API Gemini <a class="small" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">obtenir une clé</a>
          <input id="key" type="password" autocomplete="off" value="${esc(s.gemini.key)}" placeholder="AIza…" /></label>
        <label class="field">Modèle <input id="model" value="${esc(s.gemini.model)}" /></label>`;
    } else {
      const preset = s.openai.preset || "openai";
      box.innerHTML = `
        <label class="field">Fournisseur
          <select id="preset">${Object.entries(PRESETS).map(([k, v]) => `<option value="${k}" ${preset === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></label>
        <label class="field">Adresse de l'API <input id="base" value="${esc(s.openai.baseUrl)}" placeholder="https://…/v1" /></label>
        <label class="field">Clé API <span id="keylink"></span><input id="key" type="password" autocomplete="off" value="${esc(s.openai.key)}" /></label>
        <label class="field">Modèle <input id="model" value="${esc(s.openai.model)}" /></label>`;
      const link = () => { const u = PRESETS[$("#preset").value].keyUrl; $("#keylink").innerHTML = u ? `<a class="small" href="${u}" target="_blank" rel="noopener">obtenir une clé</a>` : ""; };
      link();
      $("#preset").onchange = () => {
        const pr = PRESETS[$("#preset").value];
        if (pr.baseUrl || $("#preset").value === "custom") $("#base").value = pr.baseUrl;
        $("#model").value = pr.model;
        $("#key").value = "";
        link(); persist(true);
      };
    }
    $$("#provider-cfg input").forEach((i) => i.addEventListener("change", () => persist()));
  };

  const persist = (presetChanged = false) => {
    const ai = aiSettings();
    ai.provider = $("#provider").value;
    const key = $("#key")?.value.trim(), model = $("#model")?.value.trim();
    if (ai.provider === "anthropic") ai.anthropic = { key, model: model || DEFAULTS.anthropic.model };
    if (ai.provider === "gemini") ai.gemini = { key, model: model || DEFAULTS.gemini.model };
    if (ai.provider === "openai") {
      const baseUrl = $("#base").value.trim();
      const changed = ai.openai.baseUrl !== baseUrl;
      if (changed && !presetChanged) { $("#key").value = ""; toast("Adresse modifiée : saisis une clé pour ce service."); }
      ai.openai = { preset: $("#preset").value, baseUrl, key: changed ? "" : key, model };
    }
    saveAiSettings(ai);
  };

  $("#install") && ($("#install").onclick = async () => {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    renderSettings();
  });
  $("#provider").onchange = () => { saveAiSettings({ ...aiSettings(), provider: $("#provider").value }); draw(); };
  draw();

  $("#forget-keys").onclick = () => {
    const a = aiSettings();
    for (const provider of ["anthropic", "gemini", "openai"]) a[provider].key = "";
    saveAiSettings(a); draw(); toast("Clés oubliées.");
  };
  $("#test").onclick = async () => {
    persist();
    if (aiSettings().provider === "manual") return toast("Le mode copier-coller n'a rien à tester 🙂");
    const stop = loading("Test en cours…");
    try {
      const r = await askAI({ system: "Réponds en une courte phrase, en français.", prompt: "Dis bonjour et donne une idée de dessert en 10 mots." });
      modal(`<h2>✅ Ça marche !</h2><p>${esc(r)}</p><div class="row end"><button class="btn" data-close>OK</button></div>`);
    } catch (e) { showError(e); } finally { stop(); }
  };

  $("#cp-format").onclick = () => copy(
    `Écris-moi des recettes [précise ici ce que tu veux]. Réponds uniquement avec un tableau JSON (sans texte autour), chaque recette au format suivant :\n${RECIPE_FORMAT}`);
  $("#export").onclick = () => download(`mes-recettes-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(createBackup(state), null, 2));
  $("#import").onchange = (e) => importFile(e.target.files[0]);
  $("#wipe").onclick = async () => {
    if (!(await confirmBox("Effacer les recettes, courses, menus, frigo et la cuisine en cours de cet appareil ? (Exporte d'abord si tu veux les garder.)"))) return;
    const empty = { recipes: [], shopping: [], plan: [], pantry: [], cooking: null };
    await db.replaceData(empty); Object.assign(state, empty);
    toast("Tout est effacé");
    location.hash = "#/";
  };
}

// Android (Chrome, Samsung Internet) : proposition d'installation native.
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  if (location.hash.startsWith("#/reglages")) renderSettings();
});

init().catch(showError);
