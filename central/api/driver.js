// API do app UBA Entregador. Login por PIN (cadastrado na Central) e token assinado de 16 h.
import { collectInfo } from "../shared/store.js";
import { database, ensureSchema } from "../server/database.js";
import { driverToken, pinMatches, readDriverToken } from "../server/driver-auth.js";
import { fail, httpError, readBody } from "../server/http.js";
import { needsCharge, paymentConfirmed, publicRow, setPayStage, setStatus } from "../server/orders.js";
import { attachPix, refreshPix } from "../server/pix.js";
import { asaasEnabled } from "../server/asaas.js";
import { loadSettings } from "../server/settings.js";
import { addChangeCredit, checkChangeCredit } from "../server/credits.js";
import { clearDriverLocation, cleanDriverLocation, saveDriverLocation } from "../server/locations.js";

const ACTIVE = ["confirmado", "preparando", "saiu"];
const AVAILABLE = ["preparando", "saiu"];
const COLLECT_METHODS = ["pix", "dinheiro", "cartao"];

// Freio simples contra chute de PIN (por instância).
const attempts = new Map();
function throttle(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
  const now = Date.now();
  const a = attempts.get(ip) || { n: 0, until: now + 10 * 60 * 1000 };
  if (a.until < now) { a.n = 0; a.until = now + 10 * 60 * 1000; }
  return { ip, a, blocked: a.n >= 8 };
}

const forDriver = (row) => ({ ...publicRow(row), collect: collectInfo(row) });

// O que o entregador recebeu (método, valor, observação). Pedido já pago online não cobra nada.
function collectedFrom(row, body, driver) {
  const info = collectInfo(row);
  if (info.kind === "pago") {
    return { method: row.payment?.method === "credito" ? "credito" : row.payment?.method === "pix_online" ? "pix_online" : "pix_qr", amount: Number(row.total), note: "", at: new Date().toISOString(), by: driver.id };
  }
  const c = body.collected && typeof body.collected === "object" ? body.collected : {};
  const method = COLLECT_METHODS.includes(c.method) ? c.method : null;
  const amount = Math.round(Number(c.amount) * 100) / 100;
  if (!method) throw httpError(422, "Diga como o cliente pagou.");
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) throw httpError(422, "Diga quanto recebeu.");
  return { method, amount, note: String(c.note || "").slice(0, 200), at: new Date().toISOString(), by: driver.id };
}

// Troco que o cliente deixou de crédito no app (só dinheiro; lançado uma vez por pedido).
async function saveChangeCredit(sql, row, collected, value) {
  if (!(Number(value) > 0)) return;
  if (collected.method !== "dinheiro") throw httpError(422, "Troco de crédito só vale quando o cliente pagou em dinheiro.");
  const given = Math.round((collected.amount - Number(row.total)) * 100) / 100;
  await addChangeCredit(sql, row, checkChangeCredit(row, value, given));
}

async function login(req, res, sql) {
  const t = throttle(req);
  if (t.blocked) throw httpError(429, "Muitas tentativas. Espere alguns minutos.");
  const pin = String(readBody(req).pin || "").replace(/\D/g, "");
  const { settings } = await loadSettings(sql);
  const driver = settings.drivers.find((d) => pinMatches(pin, d.pin));
  if (!driver) {
    t.a.n += 1; attempts.set(t.ip, t.a);
    await new Promise((r) => setTimeout(r, 400));
    throw httpError(401, "PIN não encontrado.");
  }
  attempts.delete(t.ip);
  return res.status(200).json({ token: driverToken(driver.id), driver: { id: driver.id, name: driver.name } });
}

async function currentDriver(req, sql) {
  const id = readDriverToken(req);
  const { settings } = await loadSettings(sql);
  const driver = settings.drivers.find((d) => d.id === id);
  if (!driver) throw httpError(401, "Seu acesso foi removido. Fale com a Central.");
  return { driver, settings };
}

async function list(req, res, sql) {
  const { driver, settings } = await currentDriver(req, sql);
  const rows = await sql.query(`SELECT * FROM delivery_orders
    WHERE created_at > NOW() - INTERVAL '2 days' AND (
      (driver_id = $1 AND status = ANY($2::text[])) OR (driver_id IS NULL AND status = ANY($3::text[]))
    ) ORDER BY created_at ASC LIMIT 100`, [driver.id, ACTIVE, AVAILABLE]);
  const doneToday = await sql.query(`SELECT COUNT(*)::int AS n FROM delivery_orders
    WHERE driver_id=$1 AND status='entregue' AND updated_at > NOW() - INTERVAL '18 hours'`, [driver.id]);
  return res.status(200).json({
    driver: { id: driver.id, name: driver.name },
    mine: rows.filter((r) => r.driver_id === driver.id).map(forDriver),
    available: rows.filter((r) => !r.driver_id).map(forDriver),
    deliveredToday: doneToday[0]?.n || 0,
    pixOnline: asaasEnabled(),
    storeWhatsapp: settings.whatsapp,
    storePixKey: settings.pixKey,
  });
}

async function act(req, res, sql) {
  const { driver } = await currentDriver(req, sql);
  const body = readBody(req);
  // Localização ao vivo: o app manda a posição a cada ~20 s enquanto está aberto.
  if (body.action === "local") {
    const loc = cleanDriverLocation(body);
    if (!loc) throw httpError(422, "Localização inválida.");
    const at = await saveDriverLocation(sql, driver.id, loc);
    return res.status(200).json({ ok: true, at });
  }
  if (body.action === "localDesligar") {
    await clearDriverLocation(sql, driver.id);
    return res.status(200).json({ ok: true });
  }
  const id = Math.trunc(Number(body.id));
  if (!id) throw httpError(400, "Pedido inválido.");
  const found = await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]);
  const row = found[0];
  if (!row) throw httpError(404, "Pedido não encontrado.");
  const mine = row.driver_id === driver.id;

  if (body.action === "pegar") {
    if (mine) return res.status(200).json({ order: forDriver(row) });
    const taken = await sql.query(`UPDATE delivery_orders SET driver_id=$2, updated_at=NOW()
      WHERE id=$1 AND driver_id IS NULL AND status = ANY($3::text[]) RETURNING *`, [id, driver.id, AVAILABLE]);
    if (!taken[0]) throw httpError(409, "Outro entregador já pegou esse pedido.");
    return res.status(200).json({ order: forDriver(taken[0]) });
  }

  if (!mine) throw httpError(403, "Esse pedido não está com você.");
  if (!ACTIVE.includes(row.status)) throw httpError(409, "Esse pedido já foi finalizado.");

  if (body.action === "saiu") {
    const updated = row.status === "saiu" ? row : await setStatus(sql, id, "saiu");
    return res.status(200).json({ order: forDriver(updated) });
  }
  if (body.action === "verificarPix") {
    return res.status(200).json({ order: forDriver(await refreshPix(sql, row, 0)) });
  }
  if (body.action === "gerarPix") {
    if (!asaasEnabled()) throw httpError(409, "Pix automático desligado. Use a chave Pix da UBA.");
    if (row.pix?.status === "pago") return res.status(200).json({ order: forDriver(row) });
    if (!row.pix) await attachPix(sql, id, Number(row.total));
    const fresh = await sql.query(`SELECT * FROM delivery_orders WHERE id=$1`, [id]);
    if (!fresh[0]?.pix) throw httpError(502, "Não deu pra gerar o QR agora. Use a chave Pix da UBA.");
    return res.status(200).json({ order: forDriver(fresh[0]) });
  }
  // Chegou no endereço: o cliente passa a ver "pague ao entregador" e a cobrança começa.
  if (body.action === "cheguei") {
    let cur = row;
    if (cur.status !== "saiu") cur = await setStatus(sql, id, "saiu");
    if (cur.arrived_at && cur.pay_stage) return res.status(200).json({ order: forDriver(cur) });
    const stage = needsCharge(cur) ? "aguardando" : "confirmado";
    const rows = await sql.query(`UPDATE delivery_orders SET arrived_at = COALESCE(arrived_at, NOW()), pay_stage = $2, pay_stage_at = NOW(), updated_at = NOW()
      WHERE id=$1 RETURNING *`, [id, stage]);
    return res.status(200).json({ order: forDriver(rows[0]) });
  }
  // Recebeu o pagamento (mesmo que o cliente não tenha tocado em "Já paguei"): confirma e guarda troco/crédito.
  if (body.action === "recebi") {
    if (!row.arrived_at) throw httpError(409, "Toque em \"Cheguei no local\" primeiro.");
    if (!needsCharge(row)) return res.status(200).json({ order: forDriver(row) });
    if (row.pay_stage === "confirmado") return res.status(200).json({ order: forDriver(row) });
    const collected = collectedFrom(row, body, driver);
    await saveChangeCredit(sql, row, collected, body.changeCredit);
    const updated = await setPayStage(sql, id, "confirmado", ["", "aguardando", "cliente_pagou", "nao_pagou"], ", collected = $4::jsonb", [JSON.stringify(collected)]);
    return res.status(200).json({ order: forDriver(updated) });
  }
  // Cliente não pagou: o pedido volta para a loja e a Central recebe o alerta.
  if (body.action === "naoPagou") {
    if (!row.arrived_at) throw httpError(409, "Toque em \"Cheguei no local\" primeiro.");
    if (!needsCharge(row)) throw httpError(409, "Esse pedido já está pago.");
    if (row.pay_stage === "confirmado") throw httpError(409, "O pagamento já foi confirmado.");
    const updated = await setPayStage(sql, id, "nao_pagou", ["", "aguardando", "cliente_pagou", "nao_pagou"]);
    return res.status(200).json({ order: forDriver(updated) });
  }
  if (body.action === "entregue") {
    if (!paymentConfirmed(row)) throw httpError(409, "Confirme o pagamento do cliente antes de entregar.");
    let collected = row.collected;
    if (!needsCharge(row) && !collected) collected = collectedFrom(row, body, driver);
    if (!collected) throw httpError(409, "Confirme o pagamento do cliente antes de entregar.");
    const updated = await setStatus(sql, id, "entregue", ", collected=$3::jsonb", [JSON.stringify(collected)]);
    return res.status(200).json({ order: forDriver(updated) });
  }
  throw httpError(400, "Ação inválida.");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    await ensureSchema(sql);
    if (req.method === "POST") return await login(req, res, sql);
    if (req.method === "GET") return await list(req, res, sql);
    if (req.method === "PATCH") return await act(req, res, sql);
    throw httpError(405, "Método não permitido.");
  } catch (error) {
    return fail(res, error, "Não foi possível falar com a Central.");
  }
}
