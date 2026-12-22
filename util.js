export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Only local raster data URLs. Never interpolate unchecked imported URLs into markup.
export function safePhoto(value) {
  if (typeof value !== "string" || value.length > 8000000) return "";
  const parts = value.match(/^data:image\/(?:jpeg|png|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  return parts && parts[1].length % 4 === 0 ? value : "";
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const UNITS = [
  "kg", "g", "mg", "l", "cl", "ml", "dl",
  "c. à soupe", "c. à café", "c.à.s", "c.à.c", "cas", "cac", "càs", "càc", "cuillère à soupe", "cuillères à soupe",
  "cuillère à café", "cuillères à café", "tasse", "tasses", "verre", "verres", "pincée", "pincées", "gousse", "gousses",
  "tranche", "tranches", "botte", "bottes", "boîte", "boîtes", "sachet", "sachets", "brin", "brins", "feuille", "feuilles",
  "poignée", "poignées", "filet", "noix", "morceau", "morceaux", "pot", "pots", "cs", "cc",
];
const FRACTIONS = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };

/** "200 g de farine (tamisée)" -> { qty: 200, unit: "g", name: "farine", note: "tamisée" } */
export function parseIngredient(line) {
  let s = line.trim().replace(/^[-•*]\s*/, "");
  if (!s) return null;
  let qty = null;
  const m = s.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])(\s*[½¼¾⅓⅔⅛])?\s*/);
  if (m) {
    const raw = m[1];
    if (FRACTIONS[raw] != null) qty = FRACTIONS[raw];
    else if (raw.includes("/")) {
      const parts = raw.split(/\s+/);
      qty = parts.reduce((acc, p) => {
        if (p.includes("/")) { const [a, b] = p.split("/").map(Number); return acc + a / b; }
        return acc + Number(p);
      }, 0);
    } else qty = parseFloat(raw.replace(",", "."));
    if (m[2]) qty += FRACTIONS[m[2].trim()] || 0;
    s = s.slice(m[0].length);
  }
  let unit = "";
  if (qty != null) {
    const lower = s.toLowerCase();
    const found = [...UNITS].sort((a, b) => b.length - a.length)
      .find((u) => lower.startsWith(u) && (lower.length === u.length || /[\s.]/.test(lower[u.length])));
    if (found) { unit = s.slice(0, found.length); s = s.slice(found.length).trim(); }
    s = s.replace(/^(de |d'|d’)/i, "");
  }
  let note = "";
  const n = s.match(/\(([^)]*)\)\s*$/);
  if (n) { note = n[1]; s = s.slice(0, n.index).trim(); }
  return { qty, unit, name: s.trim(), note };
}

export function formatQty(q) {
  if (q == null || !Number.isFinite(q)) return "";
  const whole = Math.floor(q);
  const frac = q - whole;
  const map = [[0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"]];
  if (q < 20) {
    for (const [v, sym] of map) if (Math.abs(frac - v) < 0.04) return (whole ? whole + " " : "") + sym;
    if (frac < 0.04) return String(whole);
    if (frac > 0.96) return String(whole + 1);
  }
  const r = Math.round(q * 1000) / 1000;
  return String(r).replace(".", ",");
}

export function ingredientText(ing, factor = 1) {
  const q = ing.qty != null ? formatQty(ing.qty * factor) : "";
  const vowel = /^[aeiouyéèêàâîïôûh]/i.test(ing.name || "");
  const link = ing.unit && !/^(g|kg|mg|l|cl|ml|dl)$/i.test(ing.unit) ? (vowel ? " d'" : " de ") : " ";
  const main = [q, ing.unit].filter(Boolean).join(" ");
  const body = main ? main + (ing.unit ? link : " ") + ing.name : ing.name;
  return (body + (ing.note ? ` (${ing.note})` : "")).replace(/\s+/g, " ").replace("d' ", "d'").trim();
}

// Editable values are lossless: pretty fractions and rounded displays stay display-only.
export function ingredientsToEditText(list = []) {
  return list.map(i => {
    const qty = i.qty != null && Number.isFinite(i.qty) ? String(i.qty).replace(".", ",") : "";
    return [qty, i.unit, i.name, i.note ? "(" + i.note + ")" : ""].filter(Boolean).join(" ");
  }).join("\n");
}

export function ingredientsToText(list = []) {
  return list.map((i) => ingredientText(i)).join("\n");
}

/** Mini-markdown sûr (échappé d'abord) pour afficher les réponses de l'IA. */
export function md(text) {
  const lines = esc(text).split(/\r?\n/);
  let html = "", inList = false;
  for (let line of lines) {
    line = line.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|\s)\*(.+?)\*/g, "$1<em>$2</em>");
    const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${li[1]}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) html += `<h4>${h[1]}</h4>`;
    else if (line.trim()) html += `<p>${line}</p>`;
  }
  if (inList) html += "</ul>";
  return html;
}

export function minutes(m) {
  m = Number(m) || 0;
  if (!m) return "";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`;
}

/** Compresse une photo (iPhone = très lourde) en JPEG ~1200 px. */
export function compressImage(file, max = 1200, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * r);
      c.height = Math.round(img.height * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image illisible")); };
    img.src = url;
  });
}

/** Met n'importe quel objet recette (venant d'une IA, d'un import…) au bon format. */
export function normalizeRecipe(r = {}, keep = {}) {
  const num = (v) => { const raw = String(v ?? "").trim().replace(",", "."); const n = raw === "" ? NaN : Number(raw); return Number.isFinite(n) ? n : null; };
  const ingredients = (Array.isArray(r.ingredients) ? r.ingredients : String(r.ingredients || "").split("\n"))
    .map((i) => {
      if (typeof i === "string") return parseIngredient(i);
      if (!i) return null;
      const name = i.name || i.nom || i.ingredient || "";
      return { qty: num(i.qty ?? i.quantity ?? i.quantite), unit: String(i.unit || i.unite || ""), name: String(name).trim(), note: String(i.note || "") };
    })
    .filter((i) => i && i.name);
  const steps = (Array.isArray(r.steps) ? r.steps : Array.isArray(r.etapes) ? r.etapes : String(r.steps || "").split("\n"))
    .map((s) => String(typeof s === "string" ? s : s?.text || s?.texte || "").replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  const tags = (Array.isArray(r.tags) ? r.tags : String(r.tags || "").split(","))
    .map((t) => String(t).trim().replace(/^#/, "").toLowerCase()).filter(Boolean);
  const now = Date.now();
  return {
    id: keep.id || r.id || uid(),
    title: String(r.title || r.titre || "Recette sans titre").trim(),
    description: String(r.description || "").trim(),
    emoji: r.emoji || "",
    photo: safePhoto(keep.photo ?? r.photo),
    servings: num(r.servings ?? r.portions) || 4,
    prepTime: num(r.prepTime ?? r.preparation) || 0,
    cookTime: num(r.cookTime ?? r.cuisson) || 0,
    difficulty: r.difficulty || r.difficulte || "",
    category: String(r.category || r.categorie || "").trim(),
    tags: [...new Set(tags)],
    ingredients,
    steps,
    notes: String(r.notes || "").trim(),
    source: String(r.source || "").trim(),
    favorite: keep.favorite ?? !!r.favorite,
    rating: keep.rating ?? (num(r.rating) || 0),
    extras: (Array.isArray(keep.extras ?? r.extras) ? (keep.extras ?? r.extras) : []).filter(x => x && typeof x === "object").map(x => ({ title: String(x.title || ""), content: String(x.content || ""), at: Number(x.at) || now })),
    createdAt: keep.createdAt || r.createdAt || now,
    updatedAt: now,
  };
}

export function download(filename, text, type = "application/json") {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Extrait le premier objet/tableau JSON d'une réponse d'IA (même entourée de texte ou de ```). */
export function extractJson(text) {
  const t = String(text || "").replace(/```(?:json)?/gi, "");
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error("Aucun JSON trouvé dans la réponse.");
  const open = t[start], close = open === "{" ? "}" : "]";
  const end = t.lastIndexOf(close);
  if (end < start) throw new Error("JSON incomplet dans la réponse.");
  return JSON.parse(t.slice(start, end + 1));
}
