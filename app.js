import { db, loadSettings, saveSettings } from "./db.js";
import {
  uid, esc, md, minutes, ingredientText, ingredientsToText, parseIngredient,
  compressImage, normalizeRecipe, download, extractJson,
} from "./util.js";
import {
  askAI, setManualHandler, aiSettings, aiLabel, PROVIDERS, PRESETS, DEFAULTS,
  RECIPE_ACTIONS, TEXT_ACTIONS, textAction, planAction, parseRecipeReply, RECIPE_FORMAT,
} from "./ai.js";
import { SEED } from "./seed.js";
import { ARTEFACT } from "./artefact.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $("#view");
const topbar = $("#topbar");

const state = {
  recipes: [],
  shopping: [],
  filter: { q: "", cat: "all" },
};

const CATEGORIES = ["Apéritif", "Entrée", "Plat", "Accompagnement", "Dessert", "Petit-déjeuner", "Boisson", "Sauce", "Pain", "Autre"];

/* ------------------------------------------------------------------ */
/*  Démarrage                                                          */
/* ------------------------------------------------------------------ */

async function init() {
  state.recipes = await db.all("recipes");
  state.shopping = await db.all("shopping");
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
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => reg.update()).catch(() => {});
    // Nouvelle version installée : on recharge une fois pour l'utiliser tout de suite
    let recharge = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!recharge && navigator.serviceWorker.controller) { recharge = true; location.reload(); }
    });
  }
}

function render() {
  const hash = location.hash.replace(/^#\/?/, "");
  const [route, id] = hash.split("/");
  window.scrollTo(0, 0);
  const tab = { "": "recettes", r: "recettes", edit: "recettes", new: "recettes", ia: "ia", courses: "courses", reglages: "reglages" }[route] || "recettes";
  $$("#tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  switch (route) {
    case "r": return renderRecipe(decodeURIComponent(id));
    case "edit": return renderEdit(decodeURIComponent(id));
    case "new": return renderEdit(null);
    case "ia": return renderAI();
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
            ${image ? `<a class="btn ghost" id="dl-photo" href="${image}" download="photo-recette.jpg">⬇️ Photo</a>` : ""}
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
    const recipe = normalizeRecipe({ ...data, ...extra }, asNew ? {} : keep);
    await saveRecipe(recipe);
    location.hash = `#/r/${encodeURIComponent(recipe.id)}`;
    toast(asNew ? "Recette créée ✨" : "Recette mise à jour ✨");
  } catch (e) {
    if (e.message !== "Annulé") showError(e);
  } finally { stop(); }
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
      <div class="card-img">${r.photo ? `<img src="${r.photo}" alt="" loading="lazy" />` : `<span>${esc(r.emoji || "🍽️")}</span>`}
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
    <div class="hero">${r.photo ? `<img src="${r.photo}" alt="" />` : `<span>${esc(r.emoji || "🍽️")}</span>`}</div>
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
    const items = r.ingredients.map((ing) => ({ id: uid(), text: ingredientText(ing, f), done: false, recipe: r.title, recipeId: r.id, at: Date.now() }));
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
  let i = 0;
  let wake = null;
  try { wake = await navigator.wakeLock?.request("screen"); } catch {}
  const timers = [];
  const f = servings / (r.servings || 4);
  const el = document.createElement("div");
  el.className = "cook";
  document.body.appendChild(el);
  document.body.classList.add("no-scroll");

  const stepsAll = [{ ings: true }, ...r.steps.map((s) => ({ text: s }))];
  const draw = () => {
    const s = stepsAll[i];
    const time = s.text && s.text.match(/(\d+)\s*(?:min|minutes?)\b/i);
    const hours = s.text && s.text.match(/(\d+)\s*h(?:eures?)?\b/i);
    const timerMin = time ? +time[1] : hours ? +hours[1] * 60 : 0;
    el.innerHTML = `
      <div class="cook-top">
        <button class="icon-btn" id="x" aria-label="Fermer">✕</button>
        <span>${i === 0 ? "Ingrédients" : `Étape ${i} / ${r.steps.length}`}</span>
        <span class="timers" id="timers"></span>
      </div>
      <div class="cook-progress"><div style="width:${(i / Math.max(1, stepsAll.length - 1)) * 100}%"></div></div>
      <div class="cook-body">
        ${s.ings
          ? `<h2>${esc(r.title)}</h2><p class="muted">Pour ${servings} personnes — prépare tout avant de commencer :</p>
             <ul class="ingredients big">${r.ingredients.map((ing) => `<li><span class="check"></span>${esc(ingredientText(ing, f))}</li>`).join("")}</ul>`
          : `<p class="cook-step">${esc(s.text)}</p>
             ${timerMin ? `<button class="btn primary" id="timer">⏲️ Lancer un minuteur de ${minutes(timerMin)}</button>` : ""}`}
      </div>
      <div class="cook-nav">
        <button class="btn" id="prev" ${i === 0 ? "disabled" : ""}>‹ Précédent</button>
        ${i < stepsAll.length - 1 ? `<button class="btn primary" id="next">Suivant ›</button>` : `<button class="btn primary" id="end">Terminé 🎉</button>`}
      </div>`;
    $$(".ingredients li", el).forEach((li) => li.onclick = () => li.classList.toggle("done"));
    $("#x", el).onclick = close;
    $("#prev", el).onclick = () => { i--; draw(); };
    $("#next", el) && ($("#next", el).onclick = () => { i++; draw(); });
    $("#end", el) && ($("#end", el).onclick = close);
    $("#timer", el) && ($("#timer", el).onclick = () => { startTimer(timerMin, i); });
    drawTimers();
  };
  const startTimer = (min, step) => {
    timers.push({ end: Date.now() + min * 60000, label: `É${step}`, rang: false });
    drawTimers();
    toast(`Minuteur lancé : ${minutes(min)}`);
  };
  const drawTimers = () => {
    const box = $("#timers", el);
    if (!box) return;
    box.innerHTML = timers.map((t) => {
      const left = Math.max(0, Math.round((t.end - Date.now()) / 1000));
      return `<span class="timer ${left === 0 ? "ring" : ""}">⏲️ ${t.label} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</span>`;
    }).join("");
  };
  const tick = setInterval(() => {
    timers.forEach((t) => {
      if (!t.rang && Date.now() >= t.end) {
        t.rang = true;
        beep();
        navigator.vibrate?.([300, 100, 300]);
        toast(`⏰ Minuteur ${t.label} terminé !`);
      }
    });
    drawTimers();
  }, 1000);
  function close() {
    clearInterval(tick);
    wake?.release?.();
    el.remove();
    document.body.classList.remove("no-scroll");
  }
  draw();
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.4, 0.8].forEach((t) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.3, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3);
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
        <div id="photo-prev">${photo ? `<img src="${photo}" alt="" />` : `<span>📷<br/><small>Ajouter une photo</small></span>`}</div>
      </label>
      ${photo ? `<button type="button" class="link danger small" id="rm-photo">Retirer la photo</button>` : ""}
      <div class="row">
        <label class="field emoji-field">Emoji<input name="emoji" value="${esc(r.emoji)}" maxlength="4" placeholder="🍲" /></label>
        <label class="field grow">Titre *<input name="title" required value="${esc(r.title)}" placeholder="Ex : Tarte aux pommes de mamie" /></label>
      </div>
      <label class="field">Description<input name="description" value="${esc(r.description)}" placeholder="Une phrase qui donne envie" /></label>
      <div class="row">
        <label class="field">Portions<input name="servings" type="number" min="1" inputmode="numeric" value="${r.servings}" /></label>
        <label class="field">Prépa (min)<input name="prepTime" type="number" min="0" inputmode="numeric" value="${r.prepTime || ""}" /></label>
        <label class="field">Cuisson (min)<input name="cookTime" type="number" min="0" inputmode="numeric" value="${r.cookTime || ""}" /></label>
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
        <textarea name="ingredients" rows="8" placeholder="250 g farine&#10;3 oeufs&#10;1 pincée de sel">${esc(ingredientsToText(r.ingredients))}</textarea></label>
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
    photo = await compressImage(file);
    $("#photo-prev").innerHTML = `<img src="${photo}" alt="" />`;
  };
  $("#rm-photo") && ($("#rm-photo").onclick = () => { photo = ""; $("#photo-prev").innerHTML = `<span>📷<br/><small>Ajouter une photo</small></span>`; });

  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const recipe = normalizeRecipe(
      { ...d, ingredients: d.ingredients.split("\n").map(parseIngredient).filter(Boolean), steps: d.steps.split("\n") },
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
      <button class="btn" id="go-plan">Composer le menu</button>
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
    const img = await compressImage(file, 1568, 0.85);
    const keepPhoto = await confirmPhoto(img);
    runRecipeAction({ ...RECIPE_ACTIONS.photo(), image: img }, { extra: keepPhoto ? { photo: await compressImage(file) } : {} });
  };
  $("#go-plan").onclick = async () => {
    const txt = await runTextAction(planAction(state.recipes, $("#wish").value.trim()));
    if (txt) {
      $("#plan").innerHTML = `<div class="prose plan">${md(txt)}</div><button class="btn small" id="cp-plan">📋 Copier</button>`;
      $("#cp-plan").onclick = () => copy(txt);
    }
  };
  $("#file").onchange = (e) => importFile(e.target.files[0]);
}

function confirmPhoto(img) {
  return new Promise((resolve) => {
    const m = modal(`<img src="${img}" class="preview" alt="" />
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
    const data = extractJson(await file.text());
    const list = Array.isArray(data) ? data : data.recipes || data.recettes || [data];
    const existingIds = new Set(state.recipes.map((r) => r.id));
    const recipes = list.map((x) => normalizeRecipe(x, { id: x.id && !existingIds.has(x.id) ? x.id : uid(), photo: x.photo || "", extras: x.extras || [], favorite: !!x.favorite, rating: x.rating || 0, createdAt: x.createdAt }));
    await db.putMany("recipes", recipes);
    state.recipes.push(...recipes);
    toast(`${recipes.length} recette(s) importée(s) 📥`);
    location.hash = "#/";
  } catch (e) { showError(new Error("Fichier illisible : " + e.message)); }
}

const exportable = (list) => ({ app: "mes-recettes", version: 1, exportedAt: new Date().toISOString(), recipes: list });

/* ------------------------------------------------------------------ */
/*  Liste de courses                                                   */
/* ------------------------------------------------------------------ */

function renderShopping() {
  setTop("Courses", { actions: `<button class="icon-btn" id="share-list" aria-label="Partager">📤</button>` });
  const groups = {};
  state.shopping.sort((a, b) => a.at - b.at).forEach((it) => { (groups[it.recipe || "Divers"] ||= []).push(it); });
  view.innerHTML = `
    <form id="add" class="row add-item">
      <input id="item" placeholder="Ajouter un article…" autocomplete="off" />
      <button class="btn primary">＋</button>
    </form>
    ${state.shopping.length ? "" : `<div class="empty"><p>Ta liste est vide.</p><p class="muted small">Depuis une recette, touche « 🛒 Ajouter aux courses ».</p></div>`}
    ${Object.entries(groups).map(([g, items]) => `
      <section class="block">
        <h3>${esc(g)}</h3>
        <ul class="shopping">
          ${items.map((it) => `<li class="${it.done ? "done" : ""}" data-id="${it.id}"><span class="check"></span><span class="txt">${esc(it.text)}</span><button class="x" data-rm="${it.id}" aria-label="Retirer">✕</button></li>`).join("")}
        </ul>
      </section>`).join("")}
    ${state.shopping.length ? `<div class="row wrap center">
      <button class="btn" id="clear-done">Retirer les articles cochés</button>
      <button class="btn ghost danger" id="clear-all">Tout vider</button></div>` : ""}`;

  $("#add").onsubmit = async (e) => {
    e.preventDefault();
    const v = $("#item").value.trim(); if (!v) return;
    const it = { id: uid(), text: v, done: false, recipe: "", at: Date.now() };
    await db.put("shopping", it); state.shopping.push(it); renderShopping(); $("#item").focus();
  };
  $$(".shopping li").forEach((li) => li.addEventListener("click", async (e) => {
    const it = state.shopping.find((x) => x.id === li.dataset.id);
    if (e.target.dataset.rm) {
      await db.del("shopping", it.id); state.shopping = state.shopping.filter((x) => x !== it); return renderShopping();
    }
    it.done = !it.done; await db.put("shopping", it); li.classList.toggle("done");
  }));
  $("#clear-done") && ($("#clear-done").onclick = async () => {
    for (const it of state.shopping.filter((x) => x.done)) await db.del("shopping", it.id);
    state.shopping = state.shopping.filter((x) => !x.done); renderShopping();
  });
  $("#clear-all") && ($("#clear-all").onclick = async () => {
    if (!(await confirmBox("Vider toute la liste de courses ?"))) return;
    await db.clear("shopping"); state.shopping = []; renderShopping();
  });
  $("#share-list").onclick = async () => {
    const text = "🛒 Liste de courses\n\n" + state.shopping.filter((x) => !x.done).map((x) => "• " + x.text).join("\n");
    if (navigator.share) { try { await navigator.share({ title: "Liste de courses", text }); } catch {} } else copy(text);
  };
}

/* ------------------------------------------------------------------ */
/*  Réglages                                                           */
/* ------------------------------------------------------------------ */

function renderSettings() {
  setTop("Réglages");
  const s = aiSettings();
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
      <p class="muted small">🔒 Ta clé est enregistrée uniquement sur cet appareil et n'est envoyée qu'au service choisi. Chaque service facture l'usage de sa clé API (souvent quelques centimes par recette).</p>
      <div class="row wrap"><button class="btn" id="test">Tester la connexion</button></div>
    </section>

    <section class="block">
      <h3>🧩 Format de recette pour les IA</h3>
      <p class="muted small">Demande à n'importe quelle IA de t'écrire des recettes dans ce format JSON, enregistre sa réponse dans un fichier .json, puis importe-le (onglet ✨). Plusieurs recettes : un tableau <code>[ {…}, {…} ]</code>.</p>
      <pre class="code">${esc(RECIPE_FORMAT)}</pre>
      <button class="btn small" id="cp-format">📋 Copier une consigne pour l'IA</button>
    </section>

    <section class="block">
      <h3>💾 Mes données</h3>
      <p class="muted small">${state.recipes.length} recette(s). Tout est stocké sur cet appareil : pense à exporter de temps en temps pour garder une sauvegarde (ou passer sur un autre appareil).</p>
      <div class="row wrap">
        <button class="btn" id="export">⬇️ Exporter tout (.json)</button>
        <label class="btn">⬆️ Importer<input type="file" accept=".json,application/json" id="import" hidden /></label>
        <button class="btn ghost danger" id="wipe">Tout effacer</button>
      </div>
    </section>
    <p class="muted small center">Mes Recettes · fonctionne hors ligne · aucune donnée envoyée sans ton action</p>`;

  const draw = () => {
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
        link(); persist();
      };
    }
    $$("#provider-cfg input").forEach((i) => i.addEventListener("change", persist));
  };

  const persist = () => {
    const all = loadSettings();
    const ai = aiSettings();
    ai.provider = $("#provider").value;
    const key = $("#key")?.value.trim(), model = $("#model")?.value.trim();
    if (ai.provider === "anthropic") ai.anthropic = { key, model: model || DEFAULTS.anthropic.model };
    if (ai.provider === "gemini") ai.gemini = { key, model: model || DEFAULTS.gemini.model };
    if (ai.provider === "openai") ai.openai = { preset: $("#preset").value, baseUrl: $("#base").value.trim(), key, model };
    saveSettings({ ...all, ai });
  };

  $("#install") && ($("#install").onclick = async () => {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    renderSettings();
  });
  $("#provider").onchange = () => { persist(); draw(); };
  draw();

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
  $("#export").onclick = () => download(`mes-recettes-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(exportable(state.recipes), null, 2));
  $("#import").onchange = (e) => importFile(e.target.files[0]);
  $("#wipe").onclick = async () => {
    if (!(await confirmBox("Effacer toutes les recettes et la liste de courses de cet appareil ? (Exporte d'abord si tu veux les garder.)"))) return;
    await db.clear("recipes"); await db.clear("shopping");
    state.recipes = []; state.shopping = [];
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

init();
