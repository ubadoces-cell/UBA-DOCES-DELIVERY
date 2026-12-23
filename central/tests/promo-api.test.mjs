import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");

function call(handler, { method = "GET", query = {}, body = {}, auth = false } = {}) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query, body, headers: auth ? { authorization: "Bearer teste" } : {} }, res);
  });
}
const order = (phone, extra = {}) => ({
  customer: { name: "Ana", phone, street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } },
  items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" }, ...extra,
});

await call(config, { method: "PUT", auth: true, body: { mode: "aberto" } });

test("elegibilidade pública: só diz sim/não", async () => {
  const r = await call(orders, { query: { primeiro: "88999990001" } });
  assert.equal(r.code, 200); assert.deepEqual(r.data, { eligible: true, first: true, credit: 0 });
  assert.deepEqual((await call(orders, { query: { primeiro: "12" } })).data, { eligible: false, first: false, credit: 0 });
  assert.equal((await call(orders, {})).code, 401); // lista de pedidos continua só com senha
});

test("1º pedido com aceite zera a frete; o 2º com o mesmo WhatsApp paga normal", async () => {
  const first = await call(orders, { method: "POST", body: order("(88) 9 9999-0002", { promo: "primeiro-frete" }) });
  assert.equal(first.code, 201);
  assert.equal(first.data.order.fee, 0); assert.equal(first.data.order.promo, "1º pedido: frete grátis");
  assert.equal(first.data.order.total, first.data.order.subtotal);
  assert.deepEqual((await call(orders, { query: { primeiro: "+55 88 99999-0002" } })).data, { eligible: false, first: false, credit: 0 });
  const second = await call(orders, { method: "POST", body: order("88999990002", { promo: "primeiro-frete" }) });
  assert.equal(second.code, 201); assert.equal(second.data.order.fee, 0.99); assert.equal(second.data.order.promo, "");
  const list = await call(orders, { auth: true });
  assert.equal(list.data.orders.find((o) => o.id === first.data.id).promo, "1º pedido: frete grátis");
});

test("sem aceite o 1º pedido paga a taxa; pedido cancelado devolve o direito", async () => {
  const a = await call(orders, { method: "POST", body: order("88999990003") });
  assert.equal(a.data.order.fee, 0.99);
  await call(orders, { method: "PATCH", auth: true, body: { id: a.data.id, status: "cancelado" } });
  assert.deepEqual((await call(orders, { query: { primeiro: "88999990003" } })).data, { eligible: true, first: true, credit: 0 });
});

test("loja com a promoção desligada não dá frete grátis", async () => {
  await call(config, { method: "PUT", auth: true, body: { firstOrderFree: false } });
  assert.deepEqual((await call(orders, { query: { primeiro: "88999990004" } })).data, { eligible: false, first: true, credit: 0 });
  const r = await call(orders, { method: "POST", body: order("88999990004", { promo: "primeiro-frete" }) });
  assert.equal(r.code, 201); assert.equal(r.data.order.fee, 0.99); assert.equal(r.data.order.promo, "");
});
