import { phoneKey } from "../shared/store.js";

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
  history: r.history,
  pix: r.pix ? { status: r.pix.status, payload: r.pix.payload, image: r.pix.image, value: r.pix.value, paidAt: r.pix.paidAt || null } : null,
  paidAt: r.paid_at || null,
  driverId: r.driver_id || null,
  collected: r.collected || null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function setStatus(sql, id, status, extraSql = "", extraParams = []) {
  const rows = await sql.query(`UPDATE delivery_orders SET status=$2, updated_at=NOW(),
    history = history || jsonb_build_array(jsonb_build_object('status',$2::text,'at',NOW()))${extraSql}
    WHERE id=$1 RETURNING *`, [id, status, ...extraParams]);
  return rows[0] || null;
}

// Esse WhatsApp já fez algum pedido (que não foi cancelado)? Quem decide o frete grátis do 1º pedido é o servidor.
export async function hasPriorOrder(sql, phone) {
  const key = phoneKey(phone);
  if (!key) return true;
  const rows = await sql.query(`SELECT regexp_replace(customer->>'phone','\\D','','g') AS phone FROM delivery_orders
    WHERE status <> 'cancelado' AND regexp_replace(customer->>'phone','\\D','','g') LIKE $1 LIMIT 50`, [`%${key.slice(2)}`]);
  return rows.some((r) => phoneKey(r.phone) === key);
}
