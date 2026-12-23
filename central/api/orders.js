import { randomBytes } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { PROMO_FIRST, STATUSES, buildOrder, phoneKey, storeStatus } from "../shared/store.js";
import { database, ensureSchema } from "../server/database.js";
import { isAdmin } from "../server/admin.js";
import { fail, httpError, readBody } from "../server/http.js";
import { loadSettings } from "../server/settings.js";
import { attachPix, refreshPix } from "../server/pix.js";
import { asaasEnabled } from "../server/asaas.js";
import { hasEarlierOrder, hasPriorOrder, needsCharge, publicRow, setPayStage, setStatus } from "../server/orders.js";
import { addChangeCredit, checkChangeCredit, creditBalance, spendCredit } from "../server/credits.js";
import { bairroSuggestion, geoCheck } from "../server/geocheck.js";
import { listDriverLocations } from "../server/locations.js";
import { alertNewOrder } from "../server/push.js";

async function create(req, res, sql) {
  const { settings } = await loadSettings(sql);
  const status = storeStatus(settings);
  if (!status.open) throw httpError(409, "A loja está fechada agora. Confira os horários de delivery.");
  const body = readBody(req);
  // Frete grátis no 1º pedido: só quando o cliente aceitou, a loja deixa e esse WhatsApp nunca pediu antes.
  const firstOrder = settings.firstOrderFree && body.promo === PROMO_FIRST && !(await hasPriorOrder(sql, body.customer?.phone));
  // Crédito do troco: o saldo vem do banco (nunca do navegador) e desconta sozinho, a menos que o cliente desligue.
  const credit = body.useCredit === false ? 0 : await creditBalance(sql, body.customer?.phone);
  // Super promocional: 1 por cliente, só na primeira compra desse WhatsApp.
  const superIds = new Set(settings.menu.filter((m) => m.super).map((m) => m.id));
  const wantsSuper = Array.isArray(body.items) && body.items.some((i) => superIds.has(i?.id));
  const firstBuy = wantsSuper && !(await hasPriorOrder(sql, body.customer?.phone));
  const { errors, order } = buildOrder(settings, body, { pixOnline: asaasEnabled(), firstOrder, credit, firstBuy });
  if (errors.length) return res.status(422).json({ error: errors[0], errors });
  // Confere sozinho se o GPS do cliente bate com o endereço digitado.
  if (order.customer.location) {
    const check = await geoCheck(order.customer);
    // GPS em bairro com taxa maior: pergunta ao cliente uma vez. Se ele garantir o bairro, o pedido segue com aviso na Central.
    const suggest = order.promo ? null : bairroSuggestion(settings, order.customer, check);
    if (suggest && body.bairroAsk === true && body.bairroOk !== true) {
      return res.status(409).json({ error: `Sua localização aparece no bairro ${suggest.bairro}. Confira o bairro.`, suggest });
    }
    if (suggest) check.suggest = { ...suggest, confirmed: body.bairroOk === true };
    order.customer.location.check = check;
  }
  const token = randomBytes(12).toString("base64url");
  const rows = await sql.query(`INSERT INTO delivery_orders(token,customer,items,subtotal,fee,total,payment,notes,history,promo,credit_used)
    VALUES($1,$2::jsonb,$3::jsonb,$4,$5,$6,$7::jsonb,$8,$9::jsonb,$10,$11) RETURNING id, created_at`, [
    token, JSON.stringify(order.customer), JSON.stringify(order.items), order.subtotal, order.fee, order.total,
    JSON.stringify(order.payment), order.notes, JSON.stringify([{ status: "novo", at: new Date().toISOString() }]), order.promo, order.creditUsed,
  ]);
  const id = rows[0].id;
  if (wantsSuper && await hasEarlierOrder(sql, order.customer.phone, id)) {
    await sql.query(`DELETE FROM delivery_orders WHERE id=$1`, [id]);
    throw httpError(409, "O super promocional é só para a primeira compra. Tire da sacola para continuar.");
  }
  if (order.creditUsed > 0 && !(await spendCredit(sql, id, order.customer.phone, order.creditUsed))) {
    // Dois pedidos ao mesmo tempo gastaram o mesmo crédito: este perde e o cliente refaz com o saldo certo.
    await sql.query(`DELETE FROM delivery_orders WHERE id=$1`, [id]);
    throw httpError(409, "Seu crédito mudou agora há pouco. Confira o total e envie o pedido de novo.");
  }
  // Avisa o celular da Central sem atrasar a resposta (alertNewOrder nunca lança erro).
  waitUntil(alertNewOrder(sql, id));
  const pix = order.payment.method === "pix_online" ? await attachPix(sql, id, order.total) : null;
  return res.status(201).json({
    id, token, createdAt: rows[0].created_at, order, whatsapp: settings.whatsapp,
    pix: pix ? { status: pix.status, payload: pix.payload, image: pix.image, value: pix.value } : null,
  });
}

// Consulta leve e pública: este WhatsApp ainda tem o frete grátis do 1º pedido? Só devolve sim/não.
async function eligibility(req, res, sql) {
  const { settings } = await loadSettings(sql);
  const key = phoneKey(req.query?.primeiro);
  const first = Boolean(key && !(await hasPriorOrder(sql, req.query.primeiro)));
  return res.status(200).json({ eligible: Boolean(settings.firstOrderFree && first), first, credit: await creditBalance(sql, req.query.primeiro) });
}

async function list(req, res, sql) {
  const days = Math.min(60, Math.max(1, Math.trunc(Number(req.query?.days) || 2)));
  const rows = await sql.query(`SELECT * FROM delivery_orders WHERE created_at > NOW() - ($1 || ' days')::interval
    ORDER BY created_at DESC LIMIT 500`, [String(days)]);
  // Confere no Asaas alguns Pix ainda pendentes (o webhook normalmente já resolve antes).
  const pending = rows.filter((r) => r.pix?.status === "pendente" && r.status !== "cancelado"
    && Date.now() - new Date(r.created_at).getTime() < 6 * 3600 * 1000).slice(0, 5);
  for (const r of pending) Object.assign(r, await refreshPix(sql, r, 20));
  // Onde está cada entregador (só o painel, com a senha, chega aqui).
  const { settings } = await loadSettings(sql);
  const drivers = await listDriverLocations(sql, settings).catch((error) => { console.error(error); return []; });
  return res.status(200).json({ orders: rows.map(publicRow), drivers });
}

async function update(req, res, sql) {
  const body = readBody(req);
  const id = Math.trunc(Number(body.id));
  if (body.action === "verificarPix") {
    const found = await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]);
    if (!found[0]) throw httpError(404, "Pedido não encontrado.");
    return res.status(200).json({ order: publicRow(await refreshPix(sql, found[0], 0)) });
  }
  if (body.action === "atribuir") {
    const driverId = body.driverId ? String(body.driverId) : null;
    if (driverId) {
      const { settings } = await loadSettings(sql);
      if (!settings.drivers.some((d) => d.id === driverId)) throw httpError(400, "Entregador não encontrado.");
    }
    const rows = await sql.query(`UPDATE delivery_orders SET driver_id=$2, accepted_at = CASE WHEN driver_id IS DISTINCT FROM $2 THEN NULL ELSE accepted_at END, updated_at=NOW() WHERE id=$1 RETURNING *`, [id, driverId]);
    if (!rows[0]) throw httpError(404, "Pedido não encontrado.");
    return res.status(200).json({ order: publicRow(rows[0]) });
  }
  // Central confirma o pagamento na mão (entrega da própria loja) ou reenvia um pedido que voltou.
  if (body.action === "pagamento" || body.action === "reenviar") {
    const found = (await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]))[0];
    if (!found) throw httpError(404, "Pedido não encontrado.");
    if (found.status === "entregue" || found.status === "cancelado") throw httpError(409, "Esse pedido já foi finalizado.");
    if (body.action === "reenviar") {
      const rows = await sql.query(`UPDATE delivery_orders SET pay_stage=NULL, arrived_at=NULL, pay_stage_at=NOW(), status='saiu', updated_at=NOW(),
        history = history || jsonb_build_array(jsonb_build_object('status','saiu','at',NOW())) WHERE id=$1 RETURNING *`, [id]);
      return res.status(200).json({ order: publicRow(rows[0]) });
    }
    if (!needsCharge(found)) return res.status(200).json({ order: publicRow(found) });
    const method = ["pix", "dinheiro", "cartao"].includes(body.method) ? body.method : found.payment?.method === "dinheiro" ? "dinheiro" : found.payment?.method === "cartao" ? "cartao" : "pix";
    const collected = { method, amount: Number(found.total), note: "Confirmado pela Central", at: new Date().toISOString(), by: "central" };
    if (Number(body.changeCredit) > 0) {
      if (method !== "dinheiro") throw httpError(422, "Troco de crédito só vale quando o cliente pagou em dinheiro.");
      await addChangeCredit(sql, found, checkChangeCredit(found, body.changeCredit));
    }
    const rows = await sql.query(`UPDATE delivery_orders SET arrived_at = COALESCE(arrived_at, NOW()), pay_stage='confirmado', pay_stage_at=NOW(), collected=$2::jsonb, updated_at=NOW()
      WHERE id=$1 RETURNING *`, [id, JSON.stringify(collected)]);
    return res.status(200).json({ order: publicRow(rows[0]) });
  }
  if (!STATUSES.includes(body.status) || !id) throw httpError(400, "Pedido ou status inválido.");
  // Se a cobrança na chegada já começou, só entrega depois de confirmar o pagamento.
  if (body.status === "entregue") {
    const cur = (await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]))[0];
    if (cur && (cur.pay_stage || cur.driver_id) && cur.pay_stage !== "confirmado" && needsCharge(cur)) throw httpError(409, "Confirme o pagamento antes de marcar como entregue.");
  }
  // Entregue com o troco deixado de crédito pelo cliente (a Central entregou).
  if (body.status === "entregue" && Number(body.changeCredit) > 0) {
    const found = (await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]))[0];
    if (!found) throw httpError(404, "Pedido não encontrado.");
    await addChangeCredit(sql, found, checkChangeCredit(found, body.changeCredit));
  }
  const row = await setStatus(sql, id, body.status);
  if (!row) throw httpError(404, "Pedido não encontrado.");
  return res.status(200).json({ order: publicRow(row) });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    await ensureSchema(sql);
    if (req.method === "POST") return await create(req, res, sql);
    if (req.method === "GET" && req.query?.primeiro !== undefined) return await eligibility(req, res, sql);
    if (!(await isAdmin(req))) throw httpError(401, "Senha do painel incorreta.");
    if (req.method === "GET") return await list(req, res, sql);
    if (req.method === "PATCH") return await update(req, res, sql);
    throw httpError(405, "Método não permitido.");
  } catch (error) {
    return fail(res, error, "Não foi possível registrar o pedido agora.");
  }
}
