// Localização ao vivo dos entregadores (só a última posição de cada um).
import { cleanLocation } from "../shared/store.js";

// Mais velho que isso não aparece no mapa (e nem sai da API).
export const LOCATION_MAX_AGE_H = 12;

// Ponto enviado pelo app do entregador: mesmas regras do GPS do cliente.
export function cleanDriverLocation(body) {
  return cleanLocation({ lat: body?.lat, lng: body?.lng, acc: body?.acc });
}

export async function saveDriverLocation(sql, driverId, loc) {
  const rows = await sql.query(`INSERT INTO delivery_driver_locations(driver_id,lat,lng,acc,updated_at) VALUES($1,$2,$3,$4,NOW())
    ON CONFLICT(driver_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, acc=excluded.acc, updated_at=excluded.updated_at
    RETURNING updated_at`, [driverId, loc.lat, loc.lng, loc.acc]);
  return rows[0]?.updated_at || null;
}

export async function clearDriverLocation(sql, driverId) {
  await sql.query(`DELETE FROM delivery_driver_locations WHERE driver_id=$1`, [driverId]);
}

// Para o painel (só admin): posição recente de quem ainda está cadastrado.
export async function listDriverLocations(sql, settings) {
  const rows = await sql.query(`SELECT driver_id, lat, lng, acc, updated_at FROM delivery_driver_locations
    WHERE updated_at > NOW() - ($1 || ' hours')::interval ORDER BY updated_at DESC`, [String(LOCATION_MAX_AGE_H)]);
  const names = new Map((settings?.drivers || []).map((d) => [d.id, d.name]));
  return rows.filter((r) => names.has(r.driver_id)).map((r) => ({
    id: r.driver_id, name: names.get(r.driver_id),
    lat: Number(r.lat), lng: Number(r.lng), acc: r.acc == null ? null : Number(r.acc),
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}
