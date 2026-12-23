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

// A Central manda só o que mudou no cardápio (menuDiff). Assim, uma tela aberta há tempo em outro aparelho
// não apaga combo, sabor ou preço que foi salvo depois.
// menuDiff: { edit: { id: { campo: valor } }, add: [itens], first: true (novos no começo), remove: [ids], groups: [categorias novas] }
export function mergeMenu(current, body) {
  const { menuDiff: diff, ...rest } = body && typeof body === "object" ? body : {};
  const next = { ...current, ...rest };
  if (!diff || typeof diff !== "object") return next;
  const remove = new Set(Array.isArray(diff.remove) ? diff.remove : []);
  const edit = new Map(Object.entries(diff.edit || {}));
  const menu = current.menu.filter((m) => !remove.has(m.id)).map((m) => (edit.has(m.id) ? { ...m, ...edit.get(m.id), id: m.id } : m));
  const have = new Set(menu.map((m) => m.id));
  const add = (Array.isArray(diff.add) ? diff.add : []).filter((m) => m?.id && !have.has(m.id));
  next.menu = diff.first ? [...add, ...menu] : [...menu, ...add];
  const known = new Set(current.groups.map((g) => g.id));
  const groups = (Array.isArray(diff.groups) ? diff.groups : []).filter((g) => g?.id && !known.has(g.id));
  next.groups = diff.first ? [...groups, ...current.groups] : [...current.groups, ...groups];
  return next;
}
