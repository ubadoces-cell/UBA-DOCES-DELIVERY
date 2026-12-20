// Service worker do UBA Delivery Cliente: deixa o app abrir rápido e funcionar como aplicativo instalado.
// Pedidos e preços (/api) SEMPRE vêm da internet: nunca ficam guardados aqui.
const CACHE = "uba-delivery-v10";
const SHELL = [
  "/", "/style.css?v=9", "/app.js?v=10", "/shared/store.js?v=7", "/manifest.webmanifest?v=6",
  "/assets/img/logo.png", "/assets/img/mascote-app.png", "/assets/img/icon-192.png", "/assets/img/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/assets/video/")) return; // rede direto (vídeo precisa de pedidos por partes no iPhone)

  // Páginas: tenta a internet primeiro (versão nova), cai no guardado se estiver sem sinal.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put("/", copy));
        return res;
      }).catch(() => caches.match("/")),
    );
    return;
  }

  // Arquivos e fotos: usa o guardado e atualiza em segundo plano.
  event.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    }),
  );
});
