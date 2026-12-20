import { asaasEnabled, createPixQr, findPaidPayment } from "./asaas.js";

export async function attachPix(sql, orderId, total) {
  if (!asaasEnabled()) return null;
  try {
    const pix = await createPixQr(orderId, total);
    await sql.query(`UPDATE delivery_orders SET pix=$2::jsonb, updated_at=NOW() WHERE id=$1`, [orderId, JSON.stringify(pix)]);
    return pix;
  } catch (error) {
    console.error(error);
    return null;
  }
}

export async function markPaid(sql, orderId, payment) {
  const rows = await sql.query(`UPDATE delivery_orders SET
      pix = pix || jsonb_build_object('status','pago','paidAt',NOW(),'paymentId',$2::text),
      paid_at = COALESCE(paid_at, NOW()), updated_at = NOW()
    WHERE id=$1 AND pix IS NOT NULL RETURNING *`, [orderId, String(payment.id || "")]);
  return rows[0] || null;
}

// Confere no Asaas se o Pix de um pedido chegou. Respeita um intervalo mínimo entre consultas.
export async function refreshPix(sql, row, minSeconds = 8) {
  const pix = row?.pix;
  if (!pix || pix.status === "pago" || !asaasEnabled()) return row;
  if (pix.checkedAt && Date.now() - new Date(pix.checkedAt).getTime() < minSeconds * 1000) return row;
  await sql.query(`UPDATE delivery_orders SET pix = pix || jsonb_build_object('checkedAt',NOW()) WHERE id=$1`, [row.id]);
  try {
    const paid = await findPaidPayment(pix.qrId, row.total);
    if (paid) return (await markPaid(sql, row.id, paid)) || row;
  } catch (error) {
    console.error(error);
  }
  return row;
}
