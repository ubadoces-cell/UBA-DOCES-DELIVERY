import { timingSafeEqual } from "node:crypto";
import { database, ensureSchema } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";
import { refreshPix } from "../server/pix.js";
import { loadSettings } from "../server/settings.js";
import { needsCharge, setPayStage } from "../server/orders.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "GET" && req.method !== "POST") throw httpError(405, "Método não permitido.");
    const body = req.method === "POST" ? readBody(req) : {};
    const id = Math.trunc(Number(body.id ?? req.query?.id));
    const token = String(body.t ?? req.query?.t ?? "");
    if (!id || !token) throw httpError(400, "Pedido inválido.");
    const sql = database();
    await ensureSchema(sql);
    const rows = await sql.query(`SELECT id, token, status, items, subtotal, fee, total, credit_used, change_credit, payment, history, pix, created_at, arrived_at, pay_stage, pay_stage_at
      FROM delivery_orders WHERE id=$1`, [id]);
    let row = rows[0];
    const a = Buffer.from(token); const b = Buffer.from(row?.token || "");
    if (!row || a.length !== b.length || !timingSafeEqual(a, b)) throw httpError(404, "Pedido não encontrado.");
    // O cliente avisa que pagou o entregador (só depois que ele chegou; quem confirma é o entregador).
    if (req.method === "POST") {
      if (body.action !== "paguei") throw httpError(400, "Ação inválida.");
      if (row.status !== "saiu" || !row.arrived_at || !needsCharge(row)) throw httpError(409, "O entregador ainda não chegou.");
      if (row.pay_stage === "aguardando") row = (await setPayStage(sql, id, "cliente_pagou", ["aguardando"])) || row;
    } else row = await refreshPix(sql, row, 8);
    const pix = row.pix ? { status: row.pix.status, payload: row.pix.payload, image: row.pix.image, value: row.pix.value } : null;
    // Pix da loja: só neste momento, com o entregador na porta e o pagamento ainda em aberto.
    const atDoor = row.status === "saiu" && row.arrived_at && ["aguardando", "cliente_pagou"].includes(row.pay_stage) && needsCharge(row);
    const storePix = atDoor ? (await loadSettings(sql)).settings.pixKey : "";
    return res.status(200).json({
      storePix,
      pix,
      id: row.id, status: row.status, items: row.items, subtotal: Number(row.subtotal), fee: Number(row.fee),
      total: Number(row.total), creditUsed: Number(row.credit_used) || 0, changeCredit: Number(row.change_credit) || 0, payment: row.payment, history: row.history, createdAt: row.created_at,
      arrivedAt: row.arrived_at || null, payStage: row.pay_stage || null, payStageAt: row.pay_stage_at || null,
    });
  } catch (error) {
    return fail(res, error, "Não foi possível consultar o pedido.");
  }
}
