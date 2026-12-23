// Service worker da UBA Central: abre como aplicativo e recebe o aviso de pedido novo com o app fechado.
// Pedidos e configurações (/api) SEMPRE vêm da internet: nunca ficam guardados aqui.
const CACHE = "uba-central-v5";
const SHELL = ["/", "/style.css?v=22", "/central.js?v=26", "/install.js?v=1", "/music.js?v=1", "/tabbar.js?v=2", "/map-utils.js?v=1", "/shared/store.js?v=16",
  "/manifest.webmanifest?v=1", "/assets/img/logo.png", "/assets/img/central-192.png"];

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
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("/", copy)); }
      return res;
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

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data.json(); } catch { /* aviso sem conteúdo */ }
  event.waitUntil(self.registration.showNotification(d.title || "Pedido novo", {
    body: d.body || "Abra a Central para ver.", tag: d.tag || "pedido", renotify: true, requireInteraction: true,
    icon: "/assets/img/central-192.png", badge: "/assets/img/central-192.png", vibrate: [400, 150, 400, 150, 700], data: { url: "/" },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const open = list[0];
    return open ? open.focus().then((c) => c.postMessage({ type: "pedidos" })) : self.clients.openWindow("/");
  }));
});
