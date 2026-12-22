// Confere o ponto do GPS do cliente com o endereço que ele digitou.
// Usa o mapa aberto (OpenStreetMap / Nominatim) para descobrir a rua e o bairro do ponto.

import { feeFor, findBairro } from "../shared/store.js";

export const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\b(rua|r|avenida|av|travessa|tv|trav|alameda|al|rodovia|rod|estrada|praca|pca|vila|conjunto|cj|loteamento|bairro|sitio|de|da|do|das|dos|e)\b\.?/g, " ")
  .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export function similar(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const A = new Set(x.split(" ").filter((w) => w.length > 2));
  const B = new Set(y.split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return false;
  let hit = 0; for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size) >= 0.6;
}

// O GPS caiu em outro bairro da lista, com taxa maior (ou onde não entregamos)? Devolve qual, para perguntar ao cliente.
// GPS impreciso, bairro que o mapa não sabe ou taxa igual/menor: não pergunta nada.
export function bairroSuggestion(settings, customer, check) {
  const found = check?.gpsBairro;
  if (!found || similar(found, customer.bairro)) return null;
  if (check.gpsCity && !similar(check.gpsCity, "Limoeiro do Norte")) return null;
  if ((customer.location?.acc || 0) > 150) return null;
  const listed = findBairro(settings, found) || (settings.fees || []).find((f) => norm(f.bairro) && norm(f.bairro) === norm(found));
  if (!listed) return null;
  const fee = feeFor(settings, listed.bairro);
  const chosen = feeFor(settings, customer.bairro) || 0;
  if (fee !== null && fee <= chosen) return null;
  return { bairro: listed.bairro, fee, active: fee !== null };
}

// Decide o resultado a partir do endereço que o mapa devolveu.
export function compareAddress(customer, found) {
  const gps = {
    street: found?.road || found?.pedestrian || found?.residential || "",
    bairro: found?.suburb || found?.neighbourhood || found?.quarter || found?.city_district || "",
    city: found?.city || found?.town || found?.village || found?.municipality || "",
  };
  const base = { gpsStreet: gps.street, gpsBairro: gps.bairro, gpsCity: gps.city };
  if (!found) return { status: "nao_conferido", ...base };
  if (gps.city && !similar(gps.city, "Limoeiro do Norte")) return { status: "diferente", ...base };
  const streetOk = gps.street ? similar(gps.street, customer.street) : null;
  const bairroOk = gps.bairro ? similar(gps.bairro, customer.bairro) : null;
  if (streetOk) return { status: "confere", ...base };
  if (streetOk === false) return { status: bairroOk ? "rua_diferente" : "diferente", ...base };
  if (bairroOk) return { status: "bairro_confere", ...base };
  if (bairroOk === false) return { status: "diferente", ...base };
  return { status: "nao_conferido", ...base };
}

export async function geoCheck(customer, { timeoutMs = 3500 } = {}) {
  const loc = customer?.location;
  if (!loc) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=pt-BR&lat=${loc.lat}&lon=${loc.lng}`;
    const r = await fetch(url, {
      headers: { "User-Agent": "UBA-Delivery/1.0 (pedidos UBA Doces)" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return compareAddress(customer, null);
    const data = await r.json();
    return compareAddress(customer, data?.address || null);
  } catch {
    return compareAddress(customer, null);
  }
}
