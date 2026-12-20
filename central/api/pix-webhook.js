// Webhook do Asaas (eventos de cobrança). Configure no Asaas:
//   URL: https://<site>/api/pix-webhook   ·   Token de autenticação: o mesmo de ASAAS_WEBHOOK_TOKEN
import { timingSafeEqual } from "node:crypto";
import { PAID, asaasEnabled, getPayment } from "../server/asaas.js";
import { database, ensureSchema } from "../server/database.js";
import { readBody } from "../server/http.js";
import { markPaid } from "../server/pix.js";

function tokenOk(req) {
  const expected = String(process.env.ASAAS_WEBHOOK_TOKEN || "");
  const got = String(req.headers["asaas-access-token"] || "");
  const a = Buffer.from(got); const b = Buffer.from(expected);
  return expected.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Método não permitido." });
  if (!asaasEnabled() || !tokenOk(req)) return res.status(401).json({ error: "Não autorizado." });
  try {
    const body = readBody(req);
    const hinted = body.payment || {};
    if (!["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"].includes(body.event) || !hinted.id) {
      return res.status(200).json({ ok: true, ignored: true });
    }
    // Nunca confia só no corpo do webhook: busca o pagamento de novo direto no Asaas.
    const payment = await getPayment(hinted.id);
    if (!PAID.has(payment.status) || !payment.pixQrCodeId) return res.status(200).json({ ok: true, ignored: true });
    const sql = database();
    await ensureSchema(sql);
    const rows = await sql.query(`SELECT id, total FROM delivery_orders WHERE pix->>'qrId' = $1 LIMIT 1`, [payment.pixQrCodeId]);
    const order = rows[0];
    if (!order || Number(payment.value) + 0.001 < Number(order.total)) return res.status(200).json({ ok: true, ignored: true });
    await markPaid(sql, order.id, payment);
    return res.status(200).json({ ok: true, order: order.id });
  } catch (error) {
    console.error(error);
    // 500 faz o Asaas tentar de novo depois.
    return res.status(500).json({ error: "Falha ao processar." });
  }
}
