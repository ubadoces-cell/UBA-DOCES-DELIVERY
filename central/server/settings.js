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

// WhatsApp e Pix da loja (informados pelo CHICABA). Só entram enquanto o campo da Central estiver vazio.
export const STORE_WHATSAPP = "5588996287417";
export const STORE_PIX = "00020101021126950014BR.GOV.BCB.PIX2573pix-qr.mercadopago.com/instore/ol/v2/A7VnaZWgNHTbjwOxK93H00DRaJSA0F0Drd1s5204000053039865802BR5925WILKER DAVID MAIA DE SOUZ6009SAO PAULO62080504mpis63047346";
export function withStoreDefaults(data) {
  const d = withDefaultFees(data);
  if (!d || typeof d !== "object") return d;
  return {
    ...d,
    whatsapp: String(d.whatsapp || "").replace(/\D/g, "") ? d.whatsapp : STORE_WHATSAPP,
    pixKey: String(d.pixKey || "").trim() || STORE_PIX,
  };
}

export async function loadSettings(sql) {
  await ensureSchema(sql);
  const rows = await sql.query(`SELECT data, updated_at FROM delivery_settings WHERE id=1`, []);
  if (rows[0]) return { settings: normalizeSettings(withStoreDefaults(rows[0].data)), updatedAt: rows[0].updated_at };
  return { settings: normalizeSettings(withStoreDefaults(DEFAULT_SETTINGS)), updatedAt: null };
}

export async function saveSettings(sql, settings) {
  await ensureSchema(sql);
  const clean = normalizeSettings(settings);
  const rows = await sql.query(`INSERT INTO delivery_settings(id,data,updated_at) VALUES(1,$1::jsonb,NOW())
    ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at RETURNING updated_at`,
    [JSON.stringify(clean)]);
  return { settings: normalizeSettings(withStoreDefaults(clean)), updatedAt: rows[0].updated_at };
}
