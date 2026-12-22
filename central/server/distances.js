// Distância da loja até cada bairro, pelo mapa aberto: Nominatim acha o ponto do bairro, OSRM mede o caminho pelas ruas.
import { norm } from "./geocheck.js";

const HEADERS = { "User-Agent": "UBA-Delivery/1.0 (pedidos UBA Doces)" };
const KINDS = new Set(["place", "boundary", "landuse"]);
const CENTER = { lat: -5.145, lng: -38.098 }; // Limoeiro do Norte
const MAX_KM = 60;

export function straightKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// "CJ FLORES" → "Conjunto Flores"; "FLORES (RUSSAS)" → Flores, na cidade de Russas.
export function searchTerms(bairro) {
  const city = bairro.match(/\(([^)]+)\)/)?.[1] || "Limoeiro do Norte";
  const name = bairro.replace(/\([^)]*\)/g, "").replace(/\bCJ\b\.?/i, "Conjunto").replace(/\bSTO\b\.?/i, "Santo").replace(/\bDR\b\.?/i, "Doutor").replace(/\s+/g, " ").trim();
  return { name, city, queries: [...new Set([name, name.replace(/^S[ÍI]TIO /i, "")])].map((n) => `${n}, ${city}, Ceará, Brasil`) };
}

// Só aceita quando o nome no mapa é mesmo o do bairro: melhor dizer "não achei" do que dar um km errado.
export function pickPlace(bairro, results, others = []) {
  const { name } = searchTerms(bairro);
  const wanted = norm(name);
  const taken = new Set(others.map((o) => norm(searchTerms(o).name)).filter((n) => n !== wanted));
  for (const r of Array.isArray(results) ? results : []) {
    const point = { lat: Number(r.lat), lng: Number(r.lon) };
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || straightKm(CENTER, point) > MAX_KM) continue;
    const kind = r.category || r.class;
    const hospital = kind === "amenity" && r.type === "hospital" && wanted.startsWith("hospital");
    if (!KINDS.has(kind) && !hospital) continue;
    const found = norm(r.name || String(r.display_name || "").split(",")[0]);
    if (wanted && (found === wanted || (found.startsWith(`${wanted} `) && !taken.has(found)))) return point;
  }
  return null;
}

export async function locateBairro(bairro, others = [], { wait = 1100 } = {}) {
  const { queries } = searchTerms(bairro);
  for (let i = 0; i < queries.length; i += 1) {
    if (i) await new Promise((ok) => setTimeout(ok, wait)); // o mapa pede no máximo 1 consulta por segundo
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(queries[i])}`;
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw Object.assign(new Error("O mapa não respondeu agora. Tente de novo daqui a pouco."), { statusCode: 502 });
    const point = pickPlace(bairro, await r.json(), others);
    if (point) return point;
  }
  return null;
}

// Km de rua, só a ida, da loja até cada ponto (null quando não existe caminho).
export async function roadKm(store, points) {
  if (!points.length) return [];
  const coords = [store, ...points].map((p) => `${p.lng},${p.lat}`).join(";");
  const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=distance`, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
  const data = r.ok ? await r.json() : null;
  if (data?.code !== "Ok") throw Object.assign(new Error("Não deu para medir o caminho agora. Tente de novo daqui a pouco."), { statusCode: 502 });
  return data.distances[0].slice(1).map((m) => (Number.isFinite(m) ? Math.round(m / 100) / 10 : null));
}
