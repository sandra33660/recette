// Stockage local (IndexedDB) : tout reste sur l'appareil.
const DB_NAME = "mes-recettes";
const VERSION = 1;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("recipes")) db.createObjectStore("recipes", { keyPath: "id" });
        if (!db.objectStoreNames.contains("shopping")) db.createObjectStore("shopping", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const result = fn(s);
    t.oncomplete = () => resolve(result && "result" in result ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

export const db = {
  all: (store) => tx(store, "readonly", (s) => s.getAll()),
  get: (store, id) => tx(store, "readonly", (s) => s.get(id)),
  put: (store, value) => tx(store, "readwrite", (s) => { s.put(value); return value; }),
  putMany: (store, values) => tx(store, "readwrite", (s) => { values.forEach((v) => s.put(v)); return values; }),
  del: (store, id) => tx(store, "readwrite", (s) => { s.delete(id); }),
  clear: (store) => tx(store, "readwrite", (s) => { s.clear(); }),
};

// Réglages (petits) : localStorage
const SETTINGS_KEY = "mes-recettes-reglages";
export function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}
export function saveSettings(s) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}
