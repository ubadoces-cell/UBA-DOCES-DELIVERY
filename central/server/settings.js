import { DEFAULT_SETTINGS, normalizeSettings } from "../shared/store.js";
import { ensureSchema } from "./database.js";

export async function loadSettings(sql) {
  await ensureSchema(sql);
  const rows = await sql.query(`SELECT data, updated_at FROM delivery_settings WHERE id=1`, []);
  if (rows[0]) return { settings: normalizeSettings(rows[0].data), updatedAt: rows[0].updated_at };
  return { settings: normalizeSettings(DEFAULT_SETTINGS), updatedAt: null };
}

export async function saveSettings(sql, settings) {
  await ensureSchema(sql);
  const clean = normalizeSettings(settings);
  const rows = await sql.query(`INSERT INTO delivery_settings(id,data,updated_at) VALUES(1,$1::jsonb,NOW())
    ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at RETURNING updated_at`,
    [JSON.stringify(clean)]);
  return { settings: clean, updatedAt: rows[0].updated_at };
}
