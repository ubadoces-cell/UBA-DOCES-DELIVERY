import { collectInfo, phoneKey } from "../shared/store.js";
import { refundCredit, reopenCredit } from "./credits.js";

// Formato de pedido que sai da API (painel e entregador).
export const publicRow = (r) => ({
  id: r.id,
  status: r.status,
  customer: r.customer,
  items: r.items,
  subtotal: Number(r.subtotal),
  fee: Number(r.fee),
  total: Number(r.total),
  payment: r.payment,
  notes: r.notes,
  promo: r.promo || "",
  creditUsed: Number(r.credit_used) || 0,
  changeCredit: Number(r.change_credit) || 0,
  history: r.history,
  pix: r.pix ? { status: r.pix.status, payload: r.pix.payload, image: r.pix.image, value: r.pix.value, paidAt: r.pix.paidAt || null } : null,
  paidAt: r.paid_at || null,
  driverId: r.driver_id || null,
  collected: r.collected || null,
  arrivedAt: r.arrived_at || null,
  acceptedAt: r.accepted_at || null,
  payStage: r.pay_stage || null,
  payStageAt: r.pay_stage_at || null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function setStatus(sql, id, status, extraSql = "", extraParams = []) {
  const rows = await sql.query(`UPDATE delivery_orders SET status=$2, updated_at=NOW(),
    history = history || jsonb_build_array(jsonb_build_object('status',$2::text,'at',NOW())),
    pay_stage = CASE WHEN $2::text IN ('novo','confirmado','preparando') THEN NULL ELSE pay_stage END,
    arrived_at = CASE WHEN $2::text IN ('novo','confirmado','preparando') THEN NULL ELSE arrived_at END,
    accepted_at = CASE WHEN $2::text IN ('novo','confirmado','preparando') THEN NULL ELSE accepted_at END${extraSql}
    WHERE id=$1 RETURNING *`, [id, status, ...extraParams]);
  const row = rows[0] || null;
  // Crédito do troco usado neste pedido: volta para o cliente se cancelar (e sai de novo se reabrir).
  if (row && Number(row.credit_used) > 0) await (status === "cancelado" ? refundCredit(sql, id) : reopenCredit(sql, id));
  return row;
}

// Esse WhatsApp já fez algum pedido (que não foi cancelado)? Quem decide o frete grátis do 1º pedido é o servidor.
export async function hasPriorOrder(sql, phone) {
  const key = phoneKey(phone);
  if (!key) return true;
  const rows = await sql.query(`SELECT regexp_replace(customer->>'phone','\\D','','g') AS phone FROM delivery_orders
    WHERE status <> 'cancelado' AND regexp_replace(customer->>'phone','\\D','','g') LIKE $1 LIMIT 50`, [`%${key.slice(2)}`]);
  return rows.some((r) => phoneKey(r.phone) === key);
}

// Dois envios ao mesmo tempo: existe um pedido desse WhatsApp feito antes deste?
export async function hasEarlierOrder(sql, phone, id) {
  const key = phoneKey(phone);
  const rows = await sql.query(`SELECT regexp_replace(customer->>'phone','\\D','','g') AS phone FROM delivery_orders
    WHERE status <> 'cancelado' AND id < $2 AND regexp_replace(customer->>'phone','\\D','','g') LIKE $1 LIMIT 50`, [`%${key.slice(2)}`, id]);
  return rows.some((r) => phoneKey(r.phone) === key);
}

// Pagamento na chegada. Pedido já pago online (Pix/crédito) pula a cobrança.
export const needsCharge = (row) => collectInfo(row).kind !== "pago";
// Só entrega pedido pago na entrega depois que o pagamento foi confirmado.
export const paymentConfirmed = (row) => !needsCharge(row) || row.pay_stage === "confirmado";

// Muda a etapa do pagamento. `only` limita a mudança às etapas atuais permitidas (evita corrida).
export async function setPayStage(sql, id, stage, only, extraSql = "", extraParams = []) {
  const rows = await sql.query(`UPDATE delivery_orders SET pay_stage=$2, pay_stage_at=NOW(), updated_at=NOW()${extraSql}
    WHERE id=$1 AND ($3::text[] IS NULL OR COALESCE(pay_stage,'') = ANY($3::text[])) RETURNING *`, [id, stage, only, ...extraParams]);
  return rows[0] || null;
}
