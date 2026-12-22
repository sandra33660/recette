import { normalizeRecipe, parseIngredient, ingredientText, uid, safePhoto } from "./util.js";

export const norm = (value) => String(value ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[’']/g, " ").replace(/\s+/g, " ").trim();
export const localDate = (d = new Date()) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
export const inDays = (date, offset) => { const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + offset); return localDate(d); };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (n, fallback, min, max) => Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Number(n))) : fallback;
const ID = /^[a-zA-Z0-9._:-]{1,120}$/;
const dateOK = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(value + "T12:00:00").valueOf()) && inDays(value, 0) === value;

export function validateRecipe(value) {
  if (!object(value)) throw new Error("Une recette doit être un objet JSON.");
  const title = value.title ?? value.titre;
  if (typeof title !== "string" || !title.trim() || title.length > 300) throw new Error("Titre de recette absent ou trop long.");
  const ingredients = value.ingredients;
  const steps = value.steps ?? value.etapes;
  if (!Array.isArray(ingredients) && typeof ingredients !== "string") throw new Error("Liste d'ingrédients manquante.");
  if (!Array.isArray(steps) && typeof steps !== "string") throw new Error("Étapes de préparation manquantes.");
  if (Array.isArray(ingredients) && (ingredients.length > 500 || ingredients.some(i => typeof i !== "string" && (!object(i) || typeof (i.name ?? i.nom ?? i.ingredient) !== "string")))) throw new Error("Ingrédients invalides.");
  if (Array.isArray(steps) && (steps.length > 500 || steps.some(s => typeof s !== "string" && (!object(s) || typeof (s.text ?? s.texte) !== "string")))) throw new Error("Étapes invalides.");
  const rawQty = Array.isArray(ingredients) ? ingredients.filter(object).map(i => i.qty ?? i.quantity ?? i.quantite) : [];
  const invalidNumber = n => n != null && n !== "" && (!Number.isFinite(Number(String(n).replace(",", "."))) || Number(String(n).replace(",", ".")) < 0);
  if (rawQty.some(invalidNumber) || [value.prepTime ?? value.preparation, value.cookTime ?? value.cuisson].some(invalidNumber)) throw new Error("Quantité ou durée invalide.");
  const portions = value.servings ?? value.portions;
  if (invalidNumber(portions) || Number(portions) === 0) throw new Error("Portions invalides.");
  if (value.photo && !safePhoto(value.photo)) throw new Error("Photo non reconnue (utilise une image locale JPEG, PNG, GIF ou WebP).");
  const candidate = normalizeRecipe(value, { id: ID.test(String(value.id ?? "")) ? String(value.id) : uid(), photo: safePhoto(value.photo) });
  if (candidate.ingredients.some(i => i.qty != null && (!Number.isFinite(i.qty) || i.qty < 0))) throw new Error("Quantité d'ingrédient invalide.");
  if (!Number.isFinite(candidate.servings) || candidate.servings <= 0 || !Number.isFinite(candidate.prepTime) || candidate.prepTime < 0 || !Number.isFinite(candidate.cookTime) || candidate.cookTime < 0) throw new Error("Portions ou durées invalides.");
  return candidate;
}

export function durationMinutes(text) {
  const raw = String(text || "");
  const annotated = raw.match(/\(\s*⏱[️]?\s*([^)]*)\)\s*$/u);
  const s = annotated ? annotated[1] : raw;
  const match = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h(?:eures?)?)\s*(?:(\d{1,2})(?:\s*(?:min(?:utes?)?))?)?(?![\p{L}\d])/iu);
  if (match) return Math.round(Number(match[1].replace(",", ".")) * 60 + Number(match[2] || 0));
  const minute = s.match(/(\d+)(?:\s*(?:à|[-–])\s*\d+)?\s*min(?:utes?)?\b/i);
  return minute ? Number(minute[1]) : 0;
}

const UNITS = {
  kg: ["g", 1000], g: ["g", 1], mg: ["g", 0.001],
  l: ["ml", 1000], dl: ["ml", 100], cl: ["ml", 10], ml: ["ml", 1],
  "cuillere a soupe": ["c. à soupe", 1], "cuilleres a soupe": ["c. à soupe", 1], "c. a soupe": ["c. à soupe", 1], "c.a.s": ["c. à soupe", 1], cas: ["c. à soupe", 1], cs: ["c. à soupe", 1],
  "cuillere a cafe": ["c. à café", 1], "cuilleres a cafe": ["c. à café", 1], "c. a cafe": ["c. à café", 1], "c.a.c": ["c. à café", 1], cac: ["c. à café", 1], cc: ["c. à café", 1],
};
export const canonicalName = value => norm(value).replace(/\b([a-z]{3,})s\b/g, "$1");
const numeric = value => value != null && Number.isFinite(Number(value));
const COUNT_UNITS = Object.fromEntries([
  ["tasse", "tasses"], ["verre", "verres"], ["pincée", "pincées"], ["gousse", "gousses"], ["tranche", "tranches"], ["botte", "bottes"],
  ["boîte", "boîtes"], ["sachet", "sachets"], ["brin", "brins"], ["feuille", "feuilles"], ["poignée", "poignées"], ["filet", "filets"],
  ["noix", "noix"], ["morceau", "morceaux"], ["pot", "pots"],
].flatMap(([one, many]) => [[norm(one), one], [norm(many), one]]));
function ingredientUnit(unit) {
  const name = norm(unit);
  return UNITS[name] || [COUNT_UNITS[name] || String(unit || "").toLowerCase().trim(), 1];
}
export function shoppingItem(ing, factor = 1, recipe = "", recipeId = "") {
  const ingredient = { qty: numeric(ing.qty) ? Number(ing.qty) * factor : null, unit: String(ing.unit || ""), name: String(ing.name || ""), note: String(ing.note || "") };
  return { id: uid(), ingredient, text: ingredientText(ingredient), done: false, recipe, recipeId, at: Date.now() };
}
export function aisleFor(ingredient) {
  const name = norm(ingredient.name);
  if (/\b(porc|boeuf|bœuf|poulet|canard|dinde|viande|jambon|lardon|saucisse|steak|agneau|veau)\b/.test(name)) return "🥩 Boucherie & charcuterie";
  if (/\b(poisson|saumon|thon|cabillaud|rouget|crevette|moule|huitre|truite|langouste|colin|sardine)\w*/.test(name)) return "🐟 Poissonnerie";
  if (/\b(lait|creme|beurre|fromage|oeuf|œuf|yaourt|feta|mozzarella|parmesan|ricotta|mascarpone)\w*/.test(name)) return "🧀 Frais & œufs";
  if (/\b(oignon|ail|carotte|poireau|courgette|tomate|pomme|poire|orange|citron|salade|chou|brocoli|concombre|poivron|avocat|banane|fraise|champignon|haricot vert|persil|ciboulette|gingembre|echalote|celeri|aubergine)\w*/.test(name)) return "🥕 Fruits & légumes";
  if (/\b(pain|baguette|brioche|croissant)\w*/.test(name)) return "🥖 Boulangerie";
  if (/\b(farine|sucre|sel|poivre|huile|vinaigre|riz|pate|lentille|pois chiche|semoule|epice|levure|moutarde|sauce|bouillon|chocolat|noix|conserve|cornichon|miel)\w*/.test(name)) return "🥫 Épicerie";
  return "🛒 Autres";
}
export function aggregateShopping(items) {
  const grouped = new Map();
  for (const item of items) {
    const ing = item.ingredient || parseIngredient(String(item.text || ""));
    if (!ing || !ing.name) continue;
    const [unit, factor] = ingredientUnit(ing.unit);
    const qty = numeric(ing.qty) ? Number(ing.qty) * factor : null;
    const key = JSON.stringify([canonicalName(ing.name), unit, norm(ing.note), qty === null, Boolean(item.done)]);
    let row = grouped.get(key);
    if (!row) {
      row = { ids: [], ingredient: { ...ing, qty: qty === null ? null : 0, unit }, done: Boolean(item.done), recipes: new Set(), aisle: aisleFor(ing) };
      grouped.set(key, row);
    }
    if (qty !== null) row.ingredient.qty += qty;
    row.ids.push(item.id); if (item.recipe) row.recipes.add(item.recipe);
  }
  return [...grouped.values()].map(row => {
    const ing = row.ingredient;
    if (ing.qty >= 1000 && ["g", "ml"].includes(ing.unit)) { ing.qty /= 1000; ing.unit = ing.unit === "g" ? "kg" : "l"; }
    return { ...row, recipes: [...row.recipes], text: ingredientText(ing) };
  }).sort((a, b) => Number(a.done) - Number(b.done) || a.aisle.localeCompare(b.aisle, "fr") || a.text.localeCompare(b.text, "fr"));
}
export function pantryMatches(recipes, pantry) {
  const names = new Set(pantry.map(x => canonicalName(parseIngredient(String(x))?.name || x)).filter(Boolean));
  return recipes.filter(r => r.ingredients.length).map(recipe => {
    const missing = recipe.ingredients.filter(i => !names.has(canonicalName(i.name)));
    return { recipe, missing, score: (recipe.ingredients.length - missing.length) / recipe.ingredients.length };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.missing.length - b.missing.length || a.recipe.title.localeCompare(b.recipe.title, "fr"));
}
// A generated menu only references real recipes and real slots of the chosen week.
export function validatePlanReply(raw, recipes, dates) {
  const list = Array.isArray(raw) ? raw : raw?.plan;
  if (!Array.isArray(list) || !list.length || list.length > dates.length * 2) throw new Error("Menu IA vide ou invalide.");
  const seen = new Set();
  return list.map(x => {
    if (!object(x) || !dates.includes(x.date) || !["midi", "soir"].includes(x.meal)) throw new Error("Créneau du menu IA invalide.");
    const recipe = recipes.find(r => r.id === x.recipeId);
    if (!recipe) throw new Error("Le menu IA référence une recette absente de ton livre.");
    const servings = Number(x.servings);
    if (!Number.isInteger(servings) || servings < 1 || servings > 100) throw new Error("Portions du menu IA invalides.");
    const id = x.date + ":" + x.meal;
    if (seen.has(id)) throw new Error("Le menu IA contient deux repas au même créneau.");
    seen.add(id);
    return { id, date: x.date, meal: x.meal, recipeId: recipe.id, servings };
  });
}
export function planShopping(plan, recipes) {
  return plan.flatMap(slot => {
    const r = recipes.find(x => x.id === slot.recipeId);
    if (!r) return [];
    return r.ingredients.map((ing, index) => {
      const item = shoppingItem(ing, slot.servings / r.servings, r.title, r.id);
      // The same calendar slot can be generated repeatedly without duplicate entries.
      const id = "plan:" + slot.id + ":" + index;
      return { ...item, id, planSlot: slot.id };
    });
  });
}
export function recipeFingerprint(r) {
  return JSON.stringify([norm(r.title), r.servings, r.ingredients.map(i => [i.qty, norm(i.unit), canonicalName(i.name), norm(i.note)]), r.steps.map(norm)]);
}
export function createBackup(state) {
  return { app: "mes-recettes", version: 2, exportedAt: new Date().toISOString(), recipes: state.recipes, shopping: state.shopping, plan: state.plan, pantry: state.pantry, cooking: state.cooking };
}
function mergeId(existing, incoming, overwrite = false) {
  const map = new Map(existing.map(x => [x.id, x]));
  for (const item of incoming) if (overwrite || !map.has(item.id)) map.set(item.id, item);
  return [...map.values()];
}
const validShopping = x => object(x) && typeof x.text === "string" && x.text.trim() && x.text.length < 5000 && ID.test(String(x.id || ""));
export function prepareRestore(state, input, { overwrite = false } = {}) {
  const list = Array.isArray(input) ? input : input?.recipes ?? input?.recettes ?? [input];
  const full = input?.app === "mes-recettes" && input?.version === 2;
  if (!Array.isArray(list) || list.length > 5000) throw new Error("Le fichier ne contient pas une liste de recettes valide.");
  if (full && (![input.shopping, input.plan, input.pantry].every(Array.isArray) || input.shopping.length > 20000 || input.plan.length > 5000 || input.pantry.length > 10000)) throw new Error("Sauvegarde incomplète ou trop volumineuse.");
  const recipes = [...state.recipes];
  const remap = new Map();
  let added = 0, updated = 0, duplicates = 0;
  for (const raw of list) {
    const r = validateRecipe(raw);
    const index = recipes.findIndex(x => x.id === r.id);
    const same = recipes.find(x => recipeFingerprint(x) === recipeFingerprint(r));
    if (index >= 0) {
      if (overwrite) { recipes[index] = r; updated++; } else duplicates++;
      remap.set(raw.id, r.id);
    } else if (same) {
      remap.set(raw.id, same.id); duplicates++;
    } else {
      recipes.push(r); if (raw.id != null) remap.set(raw.id, r.id); added++;
    }
  }
  const mapRecipe = id => remap.get(id) || id;
  let shopping = state.shopping, plan = state.plan, pantry = state.pantry, cooking = state.cooking;
  if (full) {
    if (input.shopping.some(x => !validShopping(x))) throw new Error("Articles de courses invalides.");
    const incoming = input.shopping.map(x => {
      const raw = x.ingredient;
      const ingredient = object(raw) && typeof raw.name === "string" && raw.name.trim() ? { name: raw.name, qty: numeric(raw.qty) ? finite(raw.qty, null, 0, 1000000000) : null, unit: String(raw.unit || ""), note: String(raw.note || "") } : null;
      return { id: String(x.id), text: x.text, ...(ingredient ? { ingredient } : {}), recipe: String(x.recipe || ""), recipeId: mapRecipe(x.recipeId), planSlot: String(x.planSlot || ""), done: Boolean(x.done), at: finite(x.at, Date.now(), 0, 9e15) };
    });
    shopping = mergeId(state.shopping, incoming, overwrite);
    const validSlots = input.plan.filter(x => object(x) && dateOK(x.date) && ["midi", "soir"].includes(x.meal) && recipes.some(r => r.id === mapRecipe(x.recipeId)));
    if (validSlots.length !== input.plan.length) throw new Error("Créneaux de repas invalides ou recettes manquantes.");
    plan = mergeId(state.plan, validSlots.map(x => ({ id: x.date + ":" + x.meal, date: x.date, meal: x.meal, recipeId: mapRecipe(x.recipeId), servings: finite(x.servings, 4, 1, 100) })), overwrite);
    if (input.pantry.some(x => typeof x !== "string" || x.length > 1000)) throw new Error("Ingrédients du placard invalides.");
    pantry = [...new Map([...state.pantry, ...input.pantry].map(x => [norm(x), x])).values()].filter(Boolean);
    if ((overwrite || !cooking) && object(input.cooking) && recipes.some(r => r.id === mapRecipe(input.cooking.recipeId))) {
      const r = recipes.find(r => r.id === mapRecipe(input.cooking.recipeId));
      cooking = normalizeCooking(input.cooking, r);
    }
  }
  return { data: { recipes, shopping, plan, pantry, cooking }, added, updated, duplicates, full };
}
export function normalizeCooking(source, recipe) {
  const c = source || {};
  return { recipeId: recipe.id, servings: Math.round(finite(c.servings, recipe.servings, 1, 100)),
    index: Math.round(finite(c.index, 0, 0, recipe.steps.length)), checked: Array.isArray(c.checked) ? [...new Set(c.checked.filter(i => Number.isInteger(i) && i >= 0 && i < recipe.ingredients.length))] : [],
    timers: Array.isArray(c.timers) ? c.timers.filter(t => object(t) && Number.isFinite(t.end) && t.end >= 0 && t.end < 9e15).map(t => ({ end: t.end, label: String(t.label || "").slice(0, 20), rang: Boolean(t.rang) })) : [] };
}
