// Service worker : ressources de Mes Recettes uniquement ; pas de clés ni réponses IA.
const PREFIX = "mes-recettes-static-";
const CACHE = PREFIX + "v5";
const SHARE_CACHE = "mes-recettes-share-inbox";
const ROOT = new URL("./", self.location.href);
const FILES = [
  "./", "index.html", "styles.css", "app.js", "db.js", "ai.js", "util.js", "domain.js", "seed.js", "artefact.js",
  "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", e => {
  // Do not skipWaiting: an existing cook/edition session must not be reloaded.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(new URL(f, ROOT), { cache: "reload" })))));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const request = e.request, url = new URL(request.url);
  if (url.origin !== ROOT.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  if (request.method === "POST" && url.pathname === new URL("share", ROOT).pathname) {
    // Android Web Share Target. Keep text/URL in a dedicated local cache; do not send to GitHub.
    e.respondWith((async () => {
      const form = await request.formData();
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const cache = await caches.open(SHARE_CACHE);
      const body = ["title", "text", "url"].map(name => String(form.get(name) || "").slice(0, 100000)).filter(Boolean).join("\n");
      await cache.put(new URL("share-inbox/" + id, ROOT), new Response(body, { headers: { "content-type": "text/plain;charset=UTF-8" } }));
      return Response.redirect(new URL("?share=" + id + "#/ia", ROOT), 303);
    })());
    return;
  }
  if (request.method !== "GET") return;
  const path = url.pathname;
  const isAsset = FILES.some(f => new URL(f, ROOT).pathname === path);
  if (!isAsset && request.mode !== "navigate") return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (request.mode === "navigate") {
      // The precached shell is versioned with the JS files; avoid mixing incompatible versions.
      const saved = await cache.match(new URL("index.html", ROOT));
      if (saved) return saved;
      try { return await fetch(request); } catch { return new Response("Mes Recettes est hors ligne.", { status: 503 }); }
    }
    const saved = await cache.match(new URL(path, ROOT));
    if (saved) return saved;
    try {
      const res = await fetch(request);
      if (res.ok) await cache.put(request, res.clone());
      return res;
    } catch { return new Response("Ressource hors ligne.", { status: 503 }); }
  })());
});
