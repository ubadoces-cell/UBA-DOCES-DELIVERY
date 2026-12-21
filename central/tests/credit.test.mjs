import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { DEFAULT_SETTINGS, buildOrder, collectInfo, normalizeSettings, paymentText, whatsappText } from "../shared/store.js";
import { useDatabaseForDev } from "../server/database.js";

// ---------- regras puras (store.js) ----------
const s = normalizeSettings({ ...DEFAULT_SETTINGS });
const customer = { name: "Ana", phone: "88999991111", street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } };
const base = { customer, items: [{ id: "chocolate_doce", qty: 2 }] }; // 14 + 0,99 = 14,99
const cash = (extra = {}) => ({ ...base, payment: { method: "dinheiro", needsChange: true, changeFor: 20, changeVia: "credito", ...extra } });

test("crédito desconta do total, limitado ao total, e o mínimo do bairro olha só os itens", () => {
  const a = buildOrder(s, { ...base, payment: { method: "pix" } }, { credit: 1.5 });
  assert.deepEqual(a.errors, []);
  assert.equal(a.order.creditUsed, 1.5); assert.equal(a.order.total, 13.49); assert.equal(a.order.subtotal, 14);
  const big = buildOrder(s, { ...base, payment: { method: "pix" } }, { credit: 500 });
  assert.equal(big.order.creditUsed, 14.99); assert.equal(big.order.total, 0);
  assert.equal(big.order.payment.method, "credito"); assert.deepEqual(big.errors, []);
  const off = buildOrder(s, { ...base, useCredit: false, payment: { method: "pix" } }, { credit: 1.5 });
  assert.equal(off.order.creditUsed, 0); assert.equal(off.order.total, 14.99);
  // Bairro com mínimo de R$ 19,99: o crédito não "paga" o mínimo.
  const min = buildOrder(s, { customer: { ...customer, bairro: "ARRAIAL" }, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" } }, { credit: 10 });
  assert.match(min.errors[0], /mínimo/);
});

test("troco como crédito: escolha gravada, conta com o total já descontado e limite de R$ 50", () => {
  const r = buildOrder(s, cash(), { credit: 0 });
  assert.deepEqual(r.errors, []);
  assert.equal(r.order.payment.changeVia, "credito"); assert.equal(r.order.payment.change, 5.01);
  assert.match(paymentText(r.order.payment), /crédito no app/);
  assert.match(collectInfo({ ...r.order }).text, /crédito no app/);
  // com crédito de R$ 1,00 o total cai para 13,99 e o troco para 20 é 6,01
  const d = buildOrder(s, cash(), { credit: 1 });
  assert.equal(d.order.total, 13.99); assert.equal(d.order.payment.change, 6.01);
  assert.match(whatsappText(d.order, 7), /Crédito do troco: -R\$ 1,00/);
  const huge = buildOrder(s, cash({ changeFor: 100 }), {});
  assert.match(huge.errors[0], /até R\$ 50,00/);
  // sem troco: nada muda
  const none = buildOrder(s, { ...base, payment: { method: "dinheiro", needsChange: false } }, {});
  assert.equal(none.order.payment.changeVia, null);
});

// ---------- API (PGlite) ----------
const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: driver } = await import("../api/driver.js");
const { default: track } = await import("../api/track.js");

function call(handler, { method = "GET", query = {}, body = {}, auth = false, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    const headers = auth ? { authorization: "Bearer teste" } : token ? { authorization: `Bearer ${token}` } : {};
    handler({ method, query, body, headers }, res);
  });
}
await call(config, { method: "PUT", auth: true, body: { mode: "aberto", firstOrderFree: false, drivers: [{ name: "Zé", pin: "1234" }] } });
const { data: login } = await call(driver, { method: "POST", body: { pin: "1234" } });
const dr = (body) => call(driver, { method: "PATCH", token: login.token, body });
const balance = async (phone) => (await call(orders, { query: { primeiro: phone } })).data.credit;
const place = (phone, extra = {}) => call(orders, { method: "POST", body: { ...cash(), customer: { ...customer, phone }, ...extra } });
// Chegada + recebimento confirmado (o fluxo novo antes de entregar). Devolve a resposta do "recebi".
const receive = async (id, collected, changeCredit) => {
  assert.equal((await dr({ id, action: "cheguei" })).code, 200);
  return dr({ id, action: "recebi", collected, ...(changeCredit ? { changeCredit } : {}) });
};
const take = async (id) => {
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id, action: "atribuir", driverId: "ze" } })).code, 200);
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id, status: "saiu" } })).code, 200);
};

test("entregador deixa o troco de crédito: lança uma vez só (idempotente)", async () => {
  const phone = "88999992001";
  const r = await place(phone);
  assert.equal(r.code, 201); assert.equal(r.data.order.payment.changeVia, "credito"); assert.equal(r.data.order.payment.change, 5.01);
  const id = r.data.id; await take(id);
  assert.equal(await balance(phone), 0);
  // não pode passar do que o cliente realmente deu a mais, nem de R$ 50, nem sem ser dinheiro
  assert.equal((await receive(id, { method: "dinheiro", amount: 20 }, 9)).code, 422);
  assert.equal((await receive(id, { method: "pix", amount: 14.99 }, 1)).code, 422);
  assert.equal(await balance(phone), 0);
  assert.equal((await receive(id, { method: "dinheiro", amount: 20 }, 5.01)).code, 200);
  assert.equal(await balance(phone), 5.01);
  const ok = await dr({ id, action: "entregue" });
  assert.equal(ok.code, 200); assert.equal(ok.data.order.changeCredit, 5.01); assert.equal(ok.data.order.status, "entregue");
  assert.equal(await balance(phone), 5.01);
  // repetir não lança de novo (pedido já finalizado + índice único)
  assert.equal((await dr({ id, action: "entregue" })).code, 409);
  const again = await call(orders, { method: "PATCH", auth: true, body: { id, status: "entregue", changeCredit: 5.01 } });
  assert.equal(again.code, 200); assert.equal(again.data.order.changeCredit, 5.01);
  assert.equal(await balance(phone), 5.01);
  // o acompanhamento do cliente mostra o crédito
  const t = await call(track, { query: { id, t: r.data.token } });
  assert.equal(t.data.changeCredit, 5.01);
});

test("pedido feito como Pix mas pago em dinheiro na entrega: troco pode virar crédito", async () => {
  const phone = "88999992099";
  const r = await place(phone, { payment: { method: "pix" } });
  assert.equal(r.code, 201);
  const id = r.data.id; await take(id);
  const total = r.data.order.total;
  const res = await receive(id, { method: "dinheiro", amount: 50 }, Math.round((50 - total) * 100) / 100);
  assert.equal(res.code, 200, JSON.stringify(res.data));
  assert.equal(await balance(phone), Math.round((50 - total) * 100) / 100);
});

test("o crédito vale em outro formato de WhatsApp, entra no próximo pedido, é limitado ao total e volta no cancelamento", async () => {
  const phone = "88999992002";
  const first = await place(phone); await take(first.data.id);
  await receive(first.data.id, { method: "dinheiro", amount: 20 }, 1.01); await dr({ id: first.data.id, action: "entregue" });
  assert.equal(await balance("+55 (88) 9 9999-2002"), 1.01);
  assert.equal(await balance("85 99999-2002"), 0); // outro DDD = outro cliente

  const second = await call(orders, { method: "POST", body: { ...base, customer: { ...customer, phone: "(88) 99999-2002" }, payment: { method: "pix" } } });
  assert.equal(second.code, 201);
  assert.equal(second.data.order.creditUsed, 1.01); assert.equal(second.data.order.total, 13.98);
  assert.equal(await balance(phone), 0);
  // sem saldo, o 3º pedido não ganha desconto
  const third = await call(orders, { method: "POST", body: { ...base, customer: { ...customer, phone }, payment: { method: "pix" } } });
  assert.equal(third.data.order.creditUsed, 0); assert.equal(third.data.order.total, 14.99);

  // cancelar devolve (uma vez só)
  const cancel = () => call(orders, { method: "PATCH", auth: true, body: { id: second.data.id, status: "cancelado" } });
  assert.equal((await cancel()).data.order.creditUsed, 1.01);
  assert.equal(await balance(phone), 1.01);
  await cancel();
  assert.equal(await balance(phone), 1.01);
  // reabrir tira o crédito de novo
  await call(orders, { method: "PATCH", auth: true, body: { id: second.data.id, status: "novo" } });
  assert.equal(await balance(phone), 0);
});

test("cliente pode desligar o uso do crédito; crédito maior que o pedido fica com o resto", async () => {
  const phone = "88999992003";
  const f = await place(phone, { payment: { method: "dinheiro", needsChange: true, changeFor: 50, changeVia: "credito" } }); await take(f.data.id);
  await receive(f.data.id, { method: "dinheiro", amount: 50 }, 35.01); await dr({ id: f.data.id, action: "entregue" });
  assert.equal(await balance(phone), 35.01);
  const off = await call(orders, { method: "POST", body: { ...base, useCredit: false, customer: { ...customer, phone }, payment: { method: "pix" } } });
  assert.equal(off.data.order.creditUsed, 0); assert.equal(await balance(phone), 35.01);
  const on = await call(orders, { method: "POST", body: { ...base, customer: { ...customer, phone }, payment: { method: "pix" } } });
  assert.equal(on.data.order.creditUsed, 14.99); assert.equal(on.data.order.total, 0);
  assert.equal(on.data.order.payment.method, "credito"); assert.equal(on.data.pix, null);
  assert.equal(await balance(phone), 20.02);
  // pedido pago só com crédito: entregador só confirma, sem cobrar
  await take(on.data.id);
  const done = await dr({ id: on.data.id, action: "entregue" });
  assert.equal(done.code, 200); assert.equal(done.data.order.collected.method, "credito");
});

test("Central entrega e deixa o troco de crédito; só dinheiro pode", async () => {
  const phone = "88999992004";
  const pixOrder = await call(orders, { method: "POST", body: { ...base, customer: { ...customer, phone }, payment: { method: "pix" } } });
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id: pixOrder.data.id, status: "entregue", changeCredit: 1 } })).code, 422);
  const o = await place(phone, { payment: { method: "dinheiro", needsChange: true, changeFor: 20, changeVia: "dinheiro" } });
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id: o.data.id, status: "entregue", changeCredit: 60 } })).code, 422);
  const r = await call(orders, { method: "PATCH", auth: true, body: { id: o.data.id, status: "entregue", changeCredit: 5.01 } });
  assert.equal(r.code, 200); assert.equal(await balance(phone), 5.01);
  assert.equal((await call(orders, { method: "PATCH", body: { id: o.data.id, status: "entregue", changeCredit: 5 } })).code, 401);
});

// ---------- pagamento na chegada ----------
const track2 = (id, t, body) => call(track, { method: "POST", body: { id, t, ...body } });
const getTrack = (id, t) => call(track, { query: { id, t } });

test("chegada: só entrega depois do pagamento confirmado; cliente avisa com o token; etapas aparecem para todos", async () => {
  const r = await place("88999993001"); const id = r.data.id; const t = r.data.token;
  await take(id);
  // sem chegar, nada de cobrar/entregar
  assert.equal((await dr({ id, action: "recebi", collected: { method: "dinheiro", amount: 20 } })).code, 409);
  assert.equal((await dr({ id, action: "entregue" })).code, 409);
  assert.equal((await track2(id, t, { action: "paguei" })).code, 409); // entregador ainda não chegou
  const a = await dr({ id, action: "cheguei" });
  assert.equal(a.code, 200); assert.equal(a.data.order.payStage, "aguardando"); assert.ok(a.data.order.arrivedAt);
  const seen = await getTrack(id, t);
  assert.equal(seen.data.payStage, "aguardando"); assert.ok(seen.data.arrivedAt);
  // token errado ou ausente não mexe no pedido
  assert.equal((await track2(id, "errado", { action: "paguei" })).code, 404);
  assert.equal((await track2(id, "", { action: "paguei" })).code, 400);
  assert.equal((await track2(id, t, { action: "outra" })).code, 400);
  const paid = await track2(id, t, { action: "paguei" });
  assert.equal(paid.code, 200); assert.equal(paid.data.payStage, "cliente_pagou");
  assert.equal((await track2(id, t, { action: "paguei" })).data.payStage, "cliente_pagou"); // idempotente
  // o entregador vê a etapa, mas ainda não pode entregar
  assert.equal((await dr({ id, action: "entregue" })).code, 409);
  const central = await call(orders, { method: "PATCH", auth: true, body: { id, status: "entregue" } });
  assert.equal(central.code, 409);
  // valor/método obrigatórios para confirmar
  assert.equal((await dr({ id, action: "recebi", collected: { method: "dinheiro" } })).code, 422);
  const ok = await dr({ id, action: "recebi", collected: { method: "dinheiro", amount: 20 } });
  assert.equal(ok.code, 200); assert.equal(ok.data.order.payStage, "confirmado"); assert.equal(ok.data.order.status, "saiu");
  assert.equal((await dr({ id, action: "naoPagou" })).code, 409); // já confirmado
  const done = await dr({ id, action: "entregue" });
  assert.equal(done.code, 200); assert.equal(done.data.order.status, "entregue"); assert.equal(done.data.order.collected.amount, 20);
});

test("chegada: pedido pago online pula a cobrança e pode entregar direto", async () => {
  const r = await place("88999993002", { payment: { method: "pix" } }); const id = r.data.id;
  await take(id);
  await db.query(`UPDATE delivery_orders SET pix = $2::jsonb WHERE id=$1`, [id, JSON.stringify({ status: "pago", payload: "x", paidAt: new Date().toISOString() })]);
  const a = await dr({ id, action: "cheguei" });
  assert.equal(a.data.order.payStage, "confirmado");
  assert.equal((await track2(id, r.data.token, { action: "paguei" })).code, 409); // nada a pagar
  assert.equal((await dr({ id, action: "naoPagou" })).code, 409);
  const done = await dr({ id, action: "entregue" });
  assert.equal(done.code, 200); assert.equal(done.data.order.status, "entregue");
  // pago online sem nem tocar em "cheguei" também entrega
  const r2 = await place("88999993003", { payment: { method: "pix" } }); await take(r2.data.id);
  await db.query(`UPDATE delivery_orders SET pix = $2::jsonb WHERE id=$1`, [r2.data.id, JSON.stringify({ status: "pago", payload: "x" })]);
  assert.equal((await dr({ id: r2.data.id, action: "entregue" })).code, 200);
});

test("chegada: cliente não pagou volta para a loja; Central vê o alerta, reenvia ou cancela", async () => {
  const r = await place("88999993004"); const id = r.data.id;
  await take(id); await dr({ id, action: "cheguei" });
  const n = await dr({ id, action: "naoPagou" });
  assert.equal(n.code, 200); assert.equal(n.data.order.payStage, "nao_pagou"); assert.equal(n.data.order.status, "saiu");
  assert.equal((await dr({ id, action: "entregue" })).code, 409);
  const list = await call(orders, { auth: true });
  assert.equal(list.data.orders.find((o) => o.id === id).payStage, "nao_pagou");
  assert.equal((await track2(id, r.data.token, { action: "paguei" })).data.payStage, "nao_pagou"); // cliente não "des-faz" o alerta
  // Central reenvia: volta ao começo da chegada
  const again = await call(orders, { method: "PATCH", auth: true, body: { id, action: "reenviar" } });
  assert.equal(again.code, 200); assert.equal(again.data.order.payStage, null); assert.equal(again.data.order.arrivedAt, null);
  assert.equal((await dr({ id, action: "cheguei" })).data.order.payStage, "aguardando");
  // Central confirma na mão e libera a entrega
  assert.equal((await call(orders, { method: "PATCH", body: { id, action: "pagamento" } })).code, 401);
  const conf = await call(orders, { method: "PATCH", auth: true, body: { id, action: "pagamento", method: "pix" } });
  assert.equal(conf.data.order.payStage, "confirmado"); assert.equal(conf.data.order.collected.by, "central");
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id, status: "entregue" } })).code, 200);
  // ou cancela
  const c = await place("88999993005"); await take(c.data.id); await dr({ id: c.data.id, action: "cheguei" }); await dr({ id: c.data.id, action: "naoPagou" });
  assert.equal((await call(orders, { method: "PATCH", auth: true, body: { id: c.data.id, status: "cancelado" } })).data.order.status, "cancelado");
});
