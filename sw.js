// hält die Seite auf dem Handy, damit sie auch ohne Internet öffnet
const CACHE = "goworia-v1";
const SHELL = ["./", "index.html", "config.js", "vendor/supabase.js", "manifest.webmanifest", "icon-512.png", "apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // nur eigene alte Fassungen löschen: der Speicher gehört allen Seiten unter dieser Adresse gemeinsam
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("goworia-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // zuerst die neueste Fassung, die gespeicherte nur ohne Verbindung
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(async () => {
    const c = await caches.open(CACHE);
    return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === "navigate" ? c.match("index.html") : Response.error());
  }));
});
