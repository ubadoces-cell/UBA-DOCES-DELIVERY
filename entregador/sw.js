// Service worker do UBA Entregador: abre rápido e funciona como app instalado.
// Entregas (/api) SEMPRE vêm da internet: nunca ficam guardadas aqui.
const CACHE = "uba-entregador-v13";
const SHELL = ["/", "/style.css?v=10", "/app.js?v=13", "/tabbar.js?v=1", "/manifest.webmanifest?v=1", "/assets/img/logo.png", "/assets/img/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).then((res) => {
      const copy = res.clone(); caches.open(CACHE).then((c) => c.put("/", copy)); return res;
    }).catch(() => caches.match("/")));
    return;
  }
  event.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
