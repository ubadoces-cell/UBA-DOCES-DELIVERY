// Regras do mapa da Central (sem DOM, para dar para testar no Node).
export const MAP_CENTER = [-5.145, -38.098]; // Limoeiro do Norte - CE
export const DRIVER_STALE_MIN = 3;
export const DRIVER_HIDE_H = 12;
export const MAP_STATUSES = ["novo", "confirmado", "preparando", "saiu"];

const minutes = (at, now) => (now - new Date(at).getTime()) / 60000;

// "live" (até 3 min), "stale" (cinza) ou "hidden" (mais de 12 h ou sem dado).
export function driverFreshness(updatedAt, now = Date.now()) {
  const t = new Date(updatedAt).getTime();
  if (!Number.isFinite(t)) return "hidden";
  const m = minutes(updatedAt, now);
  if (m > DRIVER_HIDE_H * 60) return "hidden";
  return m > DRIVER_STALE_MIN ? "stale" : "live";
}

export function sinceText(at, now = Date.now()) {
  const m = Math.max(0, Math.floor(minutes(at, now)));
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return `há ${h}h${String(m % 60).padStart(2, "0")}`;
}

const validPoint = (p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))
  && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(Number(p.lat) === 0 && Number(p.lng) === 0);

// Pedidos em andamento que têm o ponto fixo do cliente.
export function mapOrders(orders) {
  return (orders || []).filter((o) => MAP_STATUSES.includes(o.status) && validPoint(o.customer?.location));
}

// Entregadores que aparecem no mapa, com o estado (ao vivo / parado).
export function mapDrivers(drivers, now = Date.now()) {
  return (drivers || []).filter(validPoint)
    .map((d) => ({ ...d, freshness: driverFreshness(d.updatedAt, now) }))
    .filter((d) => d.freshness !== "hidden");
}

export const googleMapsLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

export const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
