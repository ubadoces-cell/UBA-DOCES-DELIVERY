import { DEFAULT_SETTINGS, normalizeSettings } from "../shared/store.js";
import { ensureSchema } from "./database.js";

// Banco com a lista de bairros vazia (fees: []) usa a lista padrão de Limoeiro, sem precisar digitar tudo.
// Só troca a lista vazia; qualquer outro dado salvo fica como está.
export function withDefaultFees(data) {
  if (data && typeof data === "object" && Array.isArray(data.fees) && data.fees.length === 0) {
    return { ...data, fees: DEFAULT_SETTINGS.fees };
  }
  return data;
}

export async function loadSettings(sql) {
  await ensureSchema(sql);
  const rows = await sql.query(`SELECT data, updated_at FROM delivery_settings WHERE id=1`, []);
  if (rows[0]) return { settings: normalizeSettings(withDefaultFees(rows[0].data)), updatedAt: rows[0].updated_at };
  return { settings: normalizeSettings(DEFAULT_SETTINGS), updatedAt: null };
}

export async function saveSettings(sql, settings) {
  await ensureSchema(sql);
  const clean = normalizeSettings(settings);
  const rows = await sql.query(`INSERT INTO delivery_settings(id,data,updated_at) VALUES(1,$1::jsonb,NOW())
    ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at RETURNING updated_at`,
    [JSON.stringify(clean)]);
  return { settings: normalizeSettings(withDefaultFees(clean)), updatedAt: rows[0].updated_at };
}
