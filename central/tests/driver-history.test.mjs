import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: driver, historySince, historySummary } = await import("../api/driver.js");

function call(handler, { method = "GET", query = {}, body = {}, auth = false, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    const headers = auth ? { authorization: "Bearer teste" } : token ? { authorization: `Bearer ${token}` } : {};
    handler({ method, query, body, headers }, res);
  });
}
await call(config, { method: "PUT", auth: true, body: { mode: "aberto", firstOrderFree: false, drivers: [{ name: "Zé", pin: "1234" }, { name: "Léo", pin: "5678" }] } });
const ze = (await call(driver, { method: "POST", body: { pin: "1234" } })).data;
const leo = (await call(driver, { method: "POST", body: { pin: "5678" } })).data;
const customer = (name, phone) => ({ name, phone, street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } });
const make = async (name, phone, payment, who) => {
  const o = (await call(orders, { method: "POST", body: { customer: customer(name, phone), items: [{ id: "chocolate_doce", qty: 2 }], payment } })).data;
  await call(orders, { method: "PATCH", auth: true, body: { id: o.id, action: "atribuir", driverId: who.driver.id } });
  await call(orders, { method: "PATCH", auth: true, body: { id: o.id, status: "saiu" } });
  return o;
};
const dr = (who, body) => call(driver, { method: "PATCH", token: who.token, body });
const deliverCash = async (o, who, changeCredit) => {
  await dr(who, { id: o.id, action: "cheguei" });
  const r = await dr(who, { id: o.id, action: "recebi", collected: { method: "dinheiro", amount: 20 }, ...(changeCredit ? { changeCredit } : {}) });
  assert.equal(r.code, 200);
  assert.equal((await dr(who, { id: o.id, action: "entregue" })).code, 200);
};

const a = await make("Ana Souza", "88999990001", { method: "dinheiro", needsChange: true, changeFor: 20, changeVia: "credito" }, ze);
await deliverCash(a, ze, 3);
const b = await make("Bia Lima", "88999990002", { method: "pix" }, ze);
await dr(ze, { id: b.id, action: "cheguei" });
await dr(ze, { id: b.id, action: "recebi", collected: { method: "pix", amount: 14.99 } });
await dr(ze, { id: b.id, action: "entregue" });
const c = await make("Caio Alves", "88999990003", { method: "dinheiro", needsChange: false }, leo);
await deliverCash(c, leo);
const d = await make("Duda Reis", "88999990004", { method: "pix" }, ze);
await call(orders, { method: "PATCH", auth: true, body: { id: d.id, status: "cancelado" } });
await make("Edu Pires", "88999990005", { method: "pix" }, ze); // ainda em rota: fora do histórico

test("histórico exige o token do entregador", async () => {
  assert.equal((await call(driver, { query: { history: "7" } })).code, 401);
  assert.equal((await call(driver, { query: { history: "7" }, token: "lixo.lixo" })).code, 401);
  assert.equal((await call(driver, { query: { history: "7" }, auth: true })).code, 401); // segredo da Central não vale aqui
});

test("histórico traz só os pedidos do próprio entregador, finalizados, com os campos necessários", async () => {
  const { code, data } = await call(driver, { query: { history: "7" }, token: ze.token });
  assert.equal(code, 200);
  const ids = data.orders.map((o) => o.id);
  assert.deepEqual(new Set(ids), new Set([a.id, b.id, d.id]));
  assert.ok(!ids.includes(c.id), "pedido de outro entregador não aparece");
  assert.ok(!ids.includes(a.id + 100));
  const row = data.orders.find((o) => o.id === a.id);
  assert.equal(row.status, "entregue"); assert.equal(row.firstName, "Ana"); assert.equal(row.method, "dinheiro");
  assert.equal(row.received, 20); assert.equal(row.changeCredit, 3); assert.equal(row.fee, 0.99); assert.equal(row.bairro, "CENTRO");
  assert.equal(JSON.stringify(row).includes("88999990001"), false, "sem telefone do cliente");
  assert.equal(data.orders.find((o) => o.id === d.id).status, "cancelado");
  // mais novo primeiro
  assert.deepEqual(ids, [...ids].sort((x, y) => y - x));
  // o outro entregador vê só o dele
  const other = await call(driver, { query: { history: "7" }, token: leo.token });
  assert.deepEqual(other.data.orders.map((o) => o.id), [c.id]);
});

test("resumo: dinheiro, Pix, cartão e soma das taxas; período limitado a 31 dias", async () => {
  const { data } = await call(driver, { query: { history: "1" }, token: ze.token });
  assert.equal(data.summary.count, 2); assert.equal(data.summary.cancelled, 1);
  assert.equal(data.summary.credit, 3);
  assert.equal(data.summary.cash, 17.99); assert.equal(data.summary.pix, 14.99);
  assert.equal(data.summary.fees, 1.98);
  assert.equal((await call(driver, { query: { history: "999" }, token: ze.token })).data.days, 31);
  assert.equal((await call(driver, { query: { history: "abc" }, token: ze.token })).data.days, 1);
  // lista normal continua igual
  const list = await call(driver, { token: ze.token });
  assert.ok(Array.isArray(list.data.mine) && Array.isArray(list.data.available));
});

test("janela do histórico começa à meia-noite de Fortaleza", () => {
  const now = Date.parse("2026-12-21T02:30:00Z"); // 20/12 23:30 em Fortaleza
  assert.equal(historySince(1, now).since.toISOString(), "2026-12-20T03:00:00.000Z");
  assert.equal(historySince(7, now).since.toISOString(), "2026-12-14T03:00:00.000Z");
  assert.equal(historySummary([]).count, 0);
});
