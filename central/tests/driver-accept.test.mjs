import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: driver } = await import("../api/driver.js");

function call(handler, { method = "GET", query = {}, body = {}, auth = false, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    const headers = auth ? { authorization: "Bearer teste" } : token ? { authorization: `Bearer ${token}` } : {};
    handler({ method, query, body, headers }, res);
  });
}
await call(config, { method: "PUT", auth: true, body: { mode: "aberto", firstOrderFree: false, drivers: [{ name: "Zé", pin: "1234" }, { name: "Léo", pin: "5678" }] } });
const ze = (await call(driver, { method: "POST", body: { pin: "1234" } })).data;
const leo = (await call(driver, { method: "POST", body: { pin: "5678" } })).data;
const make = async (name, phone, who = ze) => {
  const o = (await call(orders, { method: "POST", body: { customer: { name, phone, street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } }, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" } } })).data;
  await call(orders, { method: "PATCH", auth: true, body: { id: o.id, action: "atribuir", driverId: who.driver.id } });
  await call(orders, { method: "PATCH", auth: true, body: { id: o.id, status: "saiu" } });
  return o;
};
const dr = (who, body) => call(driver, { method: "PATCH", token: who.token, body });
const mine = async (who) => (await call(driver, { token: who.token })).data.mine;

const a = await make("Ana", "88999990101");
const b = await make("Bia", "88999990102");
const c = await make("Caio", "88999990103");

test("pedido novo na lista não vem aceito", async () => {
  const m = await mine(ze);
  assert.equal(m.length, 3);
  assert.ok(m.every((o) => o.acceptedAt === null));
});

test("aceitar marca o pedido; segundo aceite é recusado até finalizar o primeiro", async () => {
  const r = await dr(ze, { id: a.id, action: "aceitar" });
  assert.equal(r.code, 200);
  assert.ok(r.data.order.acceptedAt);
  const again = await dr(ze, { id: a.id, action: "aceitar" }); // repetir é inofensivo
  assert.equal(again.code, 200);
  assert.equal(new Date(again.data.order.acceptedAt).getTime(), new Date(r.data.order.acceptedAt).getTime());
  const other = await dr(ze, { id: b.id, action: "aceitar" });
  assert.equal(other.code, 409);
  assert.match(other.data.error || other.data.message || JSON.stringify(other.data), new RegExp(`#${a.id}`));
});

test("cheguei no pedido aceito funciona", async () => {
  const ok = await dr(ze, { id: a.id, action: "cheguei" });
  assert.equal(ok.code, 200);
  assert.ok(ok.data.order.arrivedAt);
});

test("só o dono aceita; pedido de outro entregador dá 403", async () => {
  assert.equal((await dr(leo, { id: a.id, action: "aceitar" })).code, 403);
});

test("entregar libera o próximo; cheguei sem aceite aceita sozinho", async () => {
  await dr(ze, { id: a.id, action: "recebi", collected: { method: "pix", amount: 14.99 } });
  assert.equal((await dr(ze, { id: a.id, action: "entregue" })).code, 200);
  const r = await dr(ze, { id: b.id, action: "cheguei" }); // pedido antigo, sem aceite: chegar aceita
  assert.equal(r.code, 200);
  assert.ok(r.data.order.acceptedAt);
  assert.equal((await dr(ze, { id: c.id, action: "aceitar" })).code, 409);
});

test("cliente não pagou libera o entregador para aceitar outro", async () => {
  assert.equal((await dr(ze, { id: b.id, action: "naoPagou" })).code, 200);
  assert.equal((await dr(ze, { id: c.id, action: "aceitar" })).code, 200);
});

test("Central vê acceptedAt; reatribuir limpa o aceite", async () => {
  const list = (await call(orders, { auth: true })).data.orders;
  assert.ok(list.find((o) => o.id === c.id).acceptedAt);
  const r = await call(orders, { method: "PATCH", auth: true, body: { id: c.id, action: "atribuir", driverId: leo.driver.id } });
  assert.equal(r.data.order.acceptedAt, null);
});

test("voltar o pedido para 'preparando' limpa o aceite", async () => {
  const d = await make("Duda", "88999990104", leo);
  assert.equal((await dr(leo, { id: d.id, action: "aceitar" })).code, 200);
  const r = await call(orders, { method: "PATCH", auth: true, body: { id: d.id, status: "preparando" } });
  assert.equal(r.data.order.acceptedAt, null);
});
