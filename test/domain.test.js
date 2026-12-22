import test from "node:test";
import assert from "node:assert/strict";
import { parseIngredient, formatQty, ingredientsToEditText, normalizeRecipe, safePhoto, md } from "../util.js";
import { aggregateShopping, createBackup, prepareRestore, durationMinutes, pantryMatches, planShopping, shoppingItem, validateRecipe, normalizeCooking, inDays, validatePlanReply } from "../domain.js";
import { ARTEFACT } from "../artefact.js";
const recipe = normalizeRecipe({ id: "soupe", title: "Soupe", servings: 2, ingredients: ["103 g de carottes", "1/3 c. à soupe de sel", "200 ml lait"], steps: ["Cuire 1h50."] });
const state = () => ({ recipes: [], shopping: [], plan: [], pantry: [], cooking: null });

test("les quantités de recette sont conservées et les fractions comprises", () => {
  assert.equal(parseIngredient("1 1/2 c. à soupe de sucre").qty, 1.5);
  assert.equal(parseIngredient("0,25 l lait").qty, .25);
  assert.equal(formatQty(103), "103");
  assert.deepEqual(normalizeRecipe({ ...recipe, ingredients: ingredientsToEditText(recipe.ingredients) }).ingredients, recipe.ingredients);
});
test("photo locale sûre et chaînes HTML échappées", () => {
  const img = "data:image/png;base64,AAAA";
  assert.equal(safePhoto(img), img);
  for (const bad of ['" onerror="alert(1)', "https://example.test/a.jpg", "data:image/svg+xml;base64,AAAA", "data:image/png;base64,AAAA<script>"]) {
    assert.equal(safePhoto(bad), "");
    assert.throws(() => validateRecipe({ ...recipe, photo: bad }), /Photo/);
  }
  assert.equal(md("<img src=x>"), "<p>&lt;img src=x&gt;</p>");
  assert.throws(() => validateRecipe({ title: "incomplet" }), /ingrédients/);
});
test("durées composées, minutes annotées et absence de durée", () => {
  for (const [text, expected] of [["Cuire 1h50", 110], ["Cuire 1 h 30 min.", 90], ["Cuire 2 heures", 120], ["Cuire 20 à 25 min", 20], ["Cuire 10 min (⏱ 1h05)", 65], ["Préchauffer à 180 °C.", 0]]) assert.equal(durationMinutes(text), expected, text);
});
test("courses agrégées sans additionner des unités incompatibles", () => {
  const a = shoppingItem(parseIngredient("1 kg de carottes"));
  const b = shoppingItem(parseIngredient("200 g carotte"));
  const c = shoppingItem(parseIngredient("2 carottes"));
  const d = { ...a, id: "checked", done: true };
  const rows = aggregateShopping([a,b,c,d]);
  assert.equal(rows.length, 3);
  assert.equal(rows.find(r => r.ids.includes(b.id)).ingredient.qty, 1.2);
  assert.equal(rows.find(r => r.ids.includes(b.id)).ingredient.unit, "kg");
  assert.equal(rows.find(r => r.ids.includes(d.id)).done, true);
});
test("courses : fusion des unités au singulier et au pluriel", () => {
  const rows = aggregateShopping([shoppingItem(parseIngredient("1 gousse ail")), shoppingItem(parseIngredient("2 gousses ail"))]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ingredient.qty, 3);
});
test("plan : quantités par portions et clés stables (régénération possible)", () => {
  const slot = { id: "2026-12-22:midi", date: "2026-12-22", meal: "midi", recipeId: recipe.id, servings: 4 };
  const list = planShopping([slot], [recipe]);
  assert.equal(list[0].ingredient.qty, 206);
  assert.deepEqual(list.map(i => i.id), planShopping([slot], [recipe]).map(i => i.id));
  assert.equal(inDays("2026-12-31", 1), "2027-01-01");
});
test("frigo : rapprochement des noms et ingrédients manquants", () => {
  const result = pantryMatches([recipe], ["carotte", "lait"]);
  assert.equal(result.length, 1);
  assert.equal(result[0].missing.length, 1);
  assert.equal(result[0].missing[0].name, "sel");
});
test("sauvegarde complète, réimport idempotent et restauration des données", () => {
  const current = { ...state(), recipes: [recipe], shopping: [shoppingItem(recipe.ingredients[0])], plan: [{ id: "2026-12-22:midi", date: "2026-12-22", meal: "midi", recipeId: recipe.id, servings: 4 }], pantry: ["lait"], cooking: { recipeId: recipe.id, index: 1, servings: 2, checked: [0], timers: [{ end: Date.now()+60000, label: "É1", rang: false }] } };
  const backup = createBackup(current);
  const a = prepareRestore(state(), backup).data;
  const b = prepareRestore(a, backup).data;
  for (let k of ["shopping","plan","pantry","cooking"]) assert.deepEqual(a[k], b[k], k);
  assert.equal(b.recipes.length, 1);
  assert.equal(b.cooking.index, 1);
  assert.equal(b.plan[0].recipeId, recipe.id);
  assert.equal(prepareRestore(a, { recipes: [{ ...recipe, id: "autre" }] }).duplicates, 1);
});
test("restauration rejette les photos et plans invalides sans produire de résultat", () => {
  assert.throws(() => prepareRestore(state(), { recipes: [{ ...recipe, photo: '\" onerror=\"x' }] }), /Photo/);
  const backup = { ...createBackup(state()), plan: [{ date: "2026-99-99", meal: "midi", recipeId: "absente" }] };
  assert.throws(() => prepareRestore(state(), backup), /Créneaux/);
});
test("session cuisine : bornes, contrôles et date de fin absolue", () => {
  const end = Date.now()+120000;
  const c = normalizeCooking({ index: 999, servings: 2, checked: [0,0,-1,50], timers: [{ end, label: "É1" }] }, recipe);
  assert.equal(c.index, recipe.steps.length); assert.deepEqual(c.checked, [0]); assert.equal(c.timers[0].end, end);
});
test("les 44 anciennes recettes restent valides", () => {
  assert.equal(ARTEFACT.length, 44);
  for (const old of ARTEFACT) assert.doesNotThrow(() => validateRecipe(old), old.title);
});

test("menu IA : références et créneaux vérifiés avant sauvegarde", () => {
  const slot = { date: "2026-12-22", meal: "midi", recipeId: recipe.id, servings: 2 };
  assert.equal(validatePlanReply({ plan: [slot] }, [recipe], ["2026-12-22"])[0].id, "2026-12-22:midi");
  assert.throws(() => validatePlanReply({ plan: [slot, slot] }, [recipe], ["2026-12-22"]), /deux repas|vide ou invalide/);
  assert.throws(() => validatePlanReply([{ ...slot, recipeId: "inventee" }], [recipe], ["2026-12-22"]), /absente/);
  assert.throws(() => validatePlanReply([{ ...slot, date: "2026-12-23" }], [recipe], ["2026-12-22"]), /invalide/);
});
