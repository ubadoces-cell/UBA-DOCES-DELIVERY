import { timingSafeEqual } from "node:crypto";
import { database, ensureSchema } from "../server/database.js";
import { fail, httpError } from "../server/http.js";
import { refreshPix } from "../server/pix.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "GET") throw httpError(405, "Método não permitido.");
    const id = Math.trunc(Number(req.query?.id));
    const token = String(req.query?.t || "");
    if (!id || !token) throw httpError(400, "Pedido inválido.");
    const sql = database();
    await ensureSchema(sql);
    const rows = await sql.query(`SELECT id, token, status, items, subtotal, fee, total, credit_used, change_credit, payment, history, pix, created_at
      FROM delivery_orders WHERE id=$1`, [id]);
    let row = rows[0];
    const a = Buffer.from(token); const b = Buffer.from(row?.token || "");
    if (!row || a.length !== b.length || !timingSafeEqual(a, b)) throw httpError(404, "Pedido não encontrado.");
    row = await refreshPix(sql, row, 8);
    const pix = row.pix ? { status: row.pix.status, payload: row.pix.payload, image: row.pix.image, value: row.pix.value } : null;
    return res.status(200).json({
      pix,
      id: row.id, status: row.status, items: row.items, subtotal: Number(row.subtotal), fee: Number(row.fee),
      total: Number(row.total), creditUsed: Number(row.credit_used) || 0, changeCredit: Number(row.change_credit) || 0, payment: row.payment, history: row.history, createdAt: row.created_at,
    });
  } catch (error) {
    return fail(res, error, "Não foi possível consultar o pedido.");
  }
}
