/* Quick At-Bat offline shell (scope ./quick/). Data lives in the phone's storage and the sync sheet, never in this cache.
   Bump CACHE on every deploy. */
const CACHE = "d2-quick-atbat-v3";
const ASSETS = ["./", "./index.html", "./app.js", "./qab-core.js", "./qab.css", "./manifest.webmanifest", "./qab-hero.jpg", "./qab-icon-180.png", "./qab-icon-192.png", "./qab-icon-512.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.indexOf("d2-quick-atbat-") === 0 && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || /\/sw\.js$/i.test(url.pathname)) return;
  if (!url.pathname.includes("/quick/")) return;
  // Network first so a new version shows up right away; the cache is the offline fallback.
  e.respondWith(fetch(req, { cache: "no-store" }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })
    .catch(() => caches.match(req).then((r) => r || caches.match("./index.html"))));
});
