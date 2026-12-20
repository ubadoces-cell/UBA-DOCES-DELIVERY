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
