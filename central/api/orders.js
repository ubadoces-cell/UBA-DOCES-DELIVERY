import { randomBytes } from "node:crypto";
import { STATUSES, buildOrder, storeStatus } from "../shared/store.js";
import { database, ensureSchema } from "../server/database.js";
import { fail, httpError, isAdmin, readBody } from "../server/http.js";
import { loadSettings } from "../server/settings.js";
import { attachPix, refreshPix } from "../server/pix.js";
import { asaasEnabled } from "../server/asaas.js";

const publicRow = (r) => ({
  id: r.id,
  status: r.status,
  customer: r.customer,
  items: r.items,
  subtotal: Number(r.subtotal),
  fee: Number(r.fee),
  total: Number(r.total),
  payment: r.payment,
  notes: r.notes,
  history: r.history,
  pix: r.pix ? { status: r.pix.status, payload: r.pix.payload, image: r.pix.image, value: r.pix.value, paidAt: r.pix.paidAt || null } : null,
  paidAt: r.paid_at || null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function create(req, res, sql) {
  const { settings } = await loadSettings(sql);
  const status = storeStatus(settings);
  if (!status.open) throw httpError(409, "A loja está fechada agora. Confira os horários de delivery.");
  const { errors, order } = buildOrder(settings, readBody(req), { pixOnline: asaasEnabled() });
  if (errors.length) return res.status(422).json({ error: errors[0], errors });
  const token = randomBytes(12).toString("base64url");
  const rows = await sql.query(`INSERT INTO delivery_orders(token,customer,items,subtotal,fee,total,payment,notes,history)
    VALUES($1,$2::jsonb,$3::jsonb,$4,$5,$6,$7::jsonb,$8,$9::jsonb) RETURNING id, created_at`, [
    token, JSON.stringify(order.customer), JSON.stringify(order.items), order.subtotal, order.fee, order.total,
    JSON.stringify(order.payment), order.notes, JSON.stringify([{ status: "novo", at: new Date().toISOString() }]),
  ]);
  const id = rows[0].id;
  const pix = order.payment.method === "pix_online" ? await attachPix(sql, id, order.total) : null;
  return res.status(201).json({
    id, token, createdAt: rows[0].created_at, order, whatsapp: settings.whatsapp,
    pix: pix ? { status: pix.status, payload: pix.payload, image: pix.image, value: pix.value } : null,
  });
}

async function list(req, res, sql) {
  const days = Math.min(60, Math.max(1, Math.trunc(Number(req.query?.days) || 2)));
  const rows = await sql.query(`SELECT * FROM delivery_orders WHERE created_at > NOW() - ($1 || ' days')::interval
    ORDER BY created_at DESC LIMIT 500`, [String(days)]);
  // Confere no Asaas alguns Pix ainda pendentes (o webhook normalmente já resolve antes).
  const pending = rows.filter((r) => r.pix?.status === "pendente" && r.status !== "cancelado"
    && Date.now() - new Date(r.created_at).getTime() < 6 * 3600 * 1000).slice(0, 5);
  for (const r of pending) Object.assign(r, await refreshPix(sql, r, 20));
  return res.status(200).json({ orders: rows.map(publicRow) });
}

async function update(req, res, sql) {
  const body = readBody(req);
  const id = Math.trunc(Number(body.id));
  if (body.action === "verificarPix") {
    const found = await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]);
    if (!found[0]) throw httpError(404, "Pedido não encontrado.");
    return res.status(200).json({ order: publicRow(await refreshPix(sql, found[0], 0)) });
  }
  if (!STATUSES.includes(body.status) || !id) throw httpError(400, "Pedido ou status inválido.");
  const rows = await sql.query(`UPDATE delivery_orders SET status=$2, updated_at=NOW(),
    history = history || jsonb_build_array(jsonb_build_object('status',$2::text,'at',NOW()))
    WHERE id=$1 RETURNING *`, [id, body.status]);
  if (!rows[0]) throw httpError(404, "Pedido não encontrado.");
  return res.status(200).json({ order: publicRow(rows[0]) });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    await ensureSchema(sql);
    if (req.method === "POST") return await create(req, res, sql);
    if (!isAdmin(req)) throw httpError(401, "Senha do painel incorreta.");
    if (req.method === "GET") return await list(req, res, sql);
    if (req.method === "PATCH") return await update(req, res, sql);
    throw httpError(405, "Método não permitido.");
  } catch (error) {
    return fail(res, error, "Não foi possível registrar o pedido agora.");
  }
}
