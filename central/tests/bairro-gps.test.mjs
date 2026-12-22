import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { DEFAULT_SETTINGS, feeFor, normalizeSettings } from "../shared/store.js";
import { bairroSuggestion } from "../server/geocheck.js";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
let address = null;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ address }) });
function call(handler, { method = "GET", query = {}, body = {}, auth = false } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query, body, headers: auth ? { authorization: "Bearer teste" } : {} }, res);
  });
}
const S = normalizeSettings(DEFAULT_SETTINGS);
const cust = (bairro, acc = 10) => ({ bairro, location: { lat: -5.1, lng: -38, acc } });

test("bairro sem valor fica desativado", () => {
  const off = S.fees.filter((f) => !f.active).map((f) => f.bairro);
  assert.deepEqual(off, ["ARRAIAL DA LAMBADA", "CHAPADA DO APODI", "LIMOEIRO ALTO", "PERIFERIA", "TABULEIRO ALTO"]);
  assert.equal(feeFor(S, "Periferia"), null);
  assert.equal(normalizeSettings({ ...S, freeDelivery: true }).fees.find((f) => f.bairro === "CENTRO").active, true);
});

test("sugestão só quando o GPS cai em bairro mais caro ou sem entrega", () => {
  assert.deepEqual(bairroSuggestion(S, cust("CENTRO"), { gpsBairro: "Cidade Alta", gpsCity: "Limoeiro do Norte" }), { bairro: "CIDADE ALTA", fee: 2.99, active: true });
  assert.deepEqual(bairroSuggestion(S, cust("CENTRO"), { gpsBairro: "Limoeiro Alto" }), { bairro: "LIMOEIRO ALTO", fee: null, active: false });
  assert.equal(bairroSuggestion(S, cust("CIDADE ALTA"), { gpsBairro: "Centro" }), null);
  assert.equal(bairroSuggestion(S, cust("CENTRO"), { gpsBairro: "Centro" }), null);
  assert.equal(bairroSuggestion(S, cust("CENTRO"), { gpsBairro: "Bairro que não existe" }), null);
  assert.equal(bairroSuggestion(S, cust("CENTRO"), { gpsBairro: "" }), null);
  assert.equal(bairroSuggestion(S, cust("CENTRO", 900), { gpsBairro: "Cidade Alta" }), null);
});

test("pedido pergunta o bairro uma vez e segue marcado quando o cliente garante", async () => {
  await call(config, { method: "PUT", auth: true, body: { mode: "aberto" } });
  address = { road: "Rua A", suburb: "Cidade Alta", city: "Limoeiro do Norte" };
  const body = { customer: { name: "Ana", phone: "88999990001", street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09, acc: 10 } }, items: [{ id: "chocolate_doce", qty: 3 }], payment: { method: "pix" }, bairroAsk: true };
  const ask = await call(orders, { method: "POST", body });
  assert.equal(ask.code, 409); assert.equal(ask.data.suggest.bairro, "CIDADE ALTA");
  assert.equal((await call(orders, { auth: true })).data.orders.length, 0);
  const ok = await call(orders, { method: "POST", body: { ...body, bairroOk: true } });
  assert.equal(ok.code, 201); assert.equal(ok.data.order.customer.location.check.suggest.confirmed, true);
  const old = await call(orders, { method: "POST", body: { ...body, bairroAsk: undefined } }); // app antigo não trava
  assert.equal(old.code, 201); assert.equal(old.data.order.customer.location.check.suggest.confirmed, false);
  const swap = await call(orders, { method: "POST", body: { ...body, customer: { ...body.customer, bairro: "CIDADE ALTA" } } });
  assert.equal(swap.code, 201); assert.equal(swap.data.order.fee, 2.99);
});
