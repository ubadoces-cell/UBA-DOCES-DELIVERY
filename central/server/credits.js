// Crédito do troco: o cliente deixa o troco no app e ele desconta na próxima compra.
// O saldo é a soma do livro-caixa (delivery_credits_ledger) por WhatsApp (phoneKey). O servidor é quem manda.
import { CREDIT_MAX_CHANGE, phoneKey } from "../shared/store.js";
import { httpError } from "./http.js";

const round = (n) => Math.round(Number(n) * 100) / 100;

export async function creditBalance(sql, phone) {
  const key = phoneKey(phone);
  if (!key) return 0;
  const rows = await sql.query(`SELECT COALESCE(SUM(amount),0) AS balance FROM delivery_credits_ledger WHERE phone_key=$1`, [key]);
  return Math.max(0, round(rows[0]?.balance || 0));
}

// Tira o crédito usado no pedido, só se o saldo ainda cobrir (evita gastar o mesmo crédito em dois pedidos ao mesmo tempo).
export async function spendCredit(sql, orderId, phone, amount) {
  const key = phoneKey(phone);
  const rows = await sql.query(`INSERT INTO delivery_credits_ledger(phone_key, amount, order_id, kind, note)
    SELECT $1::text, -$2::numeric, $3::int, 'uso', 'Usado no pedido'
    WHERE (SELECT COALESCE(SUM(amount),0) FROM delivery_credits_ledger WHERE phone_key=$1::text) >= $2::numeric
    ON CONFLICT (order_id, kind) WHERE order_id IS NOT NULL DO NOTHING RETURNING id`, [key, amount, orderId]);
  return rows.length > 0;
}

// Pedido cancelado: devolve o crédito que ele tinha usado (uma vez só). Reabrir o pedido desfaz a devolução.
export async function refundCredit(sql, orderId) {
  await sql.query(`INSERT INTO delivery_credits_ledger(phone_key, amount, order_id, kind, note)
    SELECT phone_key, -amount, order_id, 'ajuste', 'Crédito devolvido: pedido cancelado'
    FROM delivery_credits_ledger WHERE order_id=$1 AND kind='uso'
    ON CONFLICT (order_id, kind) WHERE order_id IS NOT NULL DO NOTHING`, [orderId]);
}
export async function reopenCredit(sql, orderId) {
  await sql.query(`DELETE FROM delivery_credits_ledger WHERE order_id=$1 AND kind='ajuste'`, [orderId]);
}

// Confere o valor do troco que virou crédito. maxByCash = quanto o cliente realmente deu a mais (quando o entregador informa).
export function checkChangeCredit(row, value, maxByCash = null) {
  const amount = round(value);
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(422, "Diga quanto do troco ficou de crédito.");
  if (amount > CREDIT_MAX_CHANGE) throw httpError(422, `O troco que fica de crédito pode ser de até R$ ${CREDIT_MAX_CHANGE},00.`);
  // Quando o entregador informa o dinheiro recebido (maxByCash), vale mesmo que o pedido tenha sido feito como Pix/cartão.
  if (maxByCash === null && row.payment?.method !== "dinheiro") throw httpError(422, "Só pedido pago em dinheiro pode deixar troco de crédito.");
  if (!phoneKey(row.customer?.phone)) throw httpError(422, "Pedido sem WhatsApp válido para guardar o crédito.");
  const cap = maxByCash !== null ? round(maxByCash) : row.payment?.change > 0 ? round(row.payment.change) : CREDIT_MAX_CHANGE;
  if (amount > cap + 0.001) throw httpError(422, `O troco deste pedido é de no máximo R$ ${cap.toFixed(2).replace(".", ",")}.`);
  return amount;
}

// Lança o troco como crédito (uma vez por pedido). Devolve o valor realmente guardado.
export async function addChangeCredit(sql, row, amount) {
  const ins = await sql.query(`INSERT INTO delivery_credits_ledger(phone_key, amount, order_id, kind, note)
    VALUES($1,$2,$3,'troco','Troco deixado de crédito') ON CONFLICT (order_id, kind) WHERE order_id IS NOT NULL DO NOTHING RETURNING amount`,
  [phoneKey(row.customer.phone), amount, row.id]);
  if (ins.length) await sql.query(`UPDATE delivery_orders SET change_credit=$2 WHERE id=$1`, [row.id, amount]);
  return ins.length ? amount : Number(row.change_credit) || 0;
}
