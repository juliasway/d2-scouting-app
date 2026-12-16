/* Old Quick At-Bat offline worker (v20). Quick At-Bat now lives inside the D2 Scouting App.
   This worker stays only to move phones that still have the old /quick/ copy: it sends every /quick/ page
   request to the redirect page from the network, and removes its own caches. */
self.addEventListener("install", (e) => { self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.indexOf("d2-quick-atbat-") === 0).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || /\/sw\.js$/i.test(url.pathname)) return;
  if (req.mode === "navigate") { e.respondWith(fetch("./index.html", { cache: "no-store" }).catch(() => caches.match("./index.html"))); }
});
