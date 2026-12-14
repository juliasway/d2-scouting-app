/* D2 Scouting App: offline shell. Data lives in the browser's storage and the sync sheet, never in this cache.
   Bump CACHE on every deploy so phones pick up the new version. Paths are relative so it works under a GitHub Pages project path. */
const CACHE = "d2-scouting-v16";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./hero.jpg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  // Only cache same-origin GET pages and assets. Never intercept POSTs, the Apps Script sync host,
  // or this service worker file (the browser must be able to download a new sw.js).
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/script\.google\.com$|script\.googleusercontent\.com$/.test(url.hostname)) return;
  if (/\/sw\.js$/i.test(url.pathname)) return;
  // Quick At-Bat (./quick/) has its own service worker; never let this one cache its pages as the main index.html.
  if (/\/quick\//.test(url.pathname)) return;
  const isDoc = req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("index.html");
  if (isDoc) {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("./index.html", copy)); return res; })
        .catch(() => caches.match("./index.html").then((r) => r || caches.match("./")))
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; }))
  );
});
