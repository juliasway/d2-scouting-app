/* D2 Scouting App: offline shell. Data lives in the browser's storage and the sync sheet, never in this cache.
   Bump CACHE on every deploy so phones pick up the new version. Paths are relative so it works under a GitHub Pages project path. */
const CACHE = "d2-scouting-v20";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./hero.jpg",
  "./quick/", "./quick/index.html", "./quick/atbat.html", "./quick/app.js", "./quick/qab-core.js", "./quick/qab.css", "./quick/qab-hero.jpg"];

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
  // v20: the old Quick At-Bat address (./quick/ or ./quick/index.html) redirects into this app; always fetch it fresh, never as this index.html.
  if (/\/quick\/(index\.html)?$/.test(url.pathname)) {
    // Network first; offline, serve the cached redirect page (its script then opens the Quick At-Bat tab from the cached app).
    if (req.mode === "navigate") event.respondWith(fetch(req, { cache: "no-store" }).catch(() => caches.match("./quick/index.html")));
    return;
  }
  // v20: the Quick At-Bat tab page inside this app: network first, cached copy when offline.
  if (/\/quick\/atbat\.html$/.test(url.pathname)) {
    event.respondWith(fetch(req, { cache: "no-store" }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("./quick/atbat.html", copy)); } return res; })
      .catch(() => caches.match("./quick/atbat.html")));
    return;
  }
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
