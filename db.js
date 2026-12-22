// Stockage local (IndexedDB) : tout reste sur l'appareil.
const DB_NAME = "mes-recettes";
const VERSION = 2;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        for (const name of ["recipes", "shopping", "meta"]) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = undefined; reject(req.error); };
      req.onblocked = () => { dbPromise = undefined; reject(new Error("Ferme les autres fenêtres Mes Recettes pour mettre à jour.")); };
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result && "result" in result ? result.result : result);
    t.onabort = t.onerror = () => reject(t.error || new Error("Enregistrement interrompu."));
  });
}

export const db = {
  all: store => tx(store, "readonly", s => s.getAll()),
  get: (store, id) => tx(store, "readonly", s => s.get(id)),
  put: (store, value) => tx(store, "readwrite", s => { s.put(value); return value; }),
  putMany: (store, values) => tx(store, "readwrite", s => { values.forEach(v => s.put(v)); return values; }),
  del: (store, id) => tx(store, "readwrite", s => { s.delete(id); }),
  clear: store => tx(store, "readwrite", s => { s.clear(); }),
  replaceShopping: items => tx("shopping", "readwrite", s => { s.clear(); items.forEach(item => s.put(item)); }),
  async replaceData({ recipes, shopping, plan, pantry, cooking }) {
    const connection = await open();
    return new Promise((resolve, reject) => {
      const t = connection.transaction(["recipes", "shopping", "meta"], "readwrite");
      t.oncomplete = resolve;
      t.onabort = t.onerror = () => reject(t.error || new Error("Restauration interrompue."));
      try {
        for (const [store, items] of [["recipes", recipes], ["shopping", shopping]]) {
          const s = t.objectStore(store); s.clear(); items.forEach(item => s.put(item));
        }
        const meta = t.objectStore("meta");
        for (const [id, value] of Object.entries({ plan, pantry, cooking })) meta.put({ id, value });
      } catch (e) { t.abort(); reject(e); }
    });
  },
};

const SETTINGS_KEY = "mes-recettes-reglages";
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
export function saveSettings(s) {
  // Explicit credential-free persistence; never accidentally serialize keys.
  const safe = { ...s };
  if (safe.ai) {
    safe.ai = { ...safe.ai };
    for (const provider of ["anthropic", "gemini", "openai"]) {
      if (safe.ai[provider]) { const { key, ...config } = safe.ai[provider]; safe.ai[provider] = config; }
    }
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(safe));
}
