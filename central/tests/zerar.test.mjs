import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: zerar } = await import("../api/zerar.js");
function call(handler, { method = "GET", body = {}, query = {}, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  });
}
const pedir = () => call(orders, { method: "POST", body: { customer: { name: "Ana", phone: "88999990001", street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } }, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" } } });

test("zerar apaga pedidos e créditos, guarda cópia e mantém as configurações", async () => {
  await call(config, { method: "PUT", token: "teste", body: { mode: "aberto", minOrder: 7, drivers: [{ name: "Zé", pin: "1234" }] } });
  await pedir(); assert.equal((await pedir()).data.id, 2);
  await db.query(`INSERT INTO delivery_credits_ledger(phone_key, amount, kind) VALUES('8899990001', 5, 'ajuste')`);
  assert.deepEqual((await call(zerar, { token: "teste" })).data, { orders: 2, open: 2, customers: 1, credit: 5 });
  assert.equal((await call(zerar, { method: "POST", body: { confirma: "ZERAR" } })).code, 401);
  assert.equal((await call(zerar, { method: "POST", token: "teste", body: { confirma: "sim" } })).code, 400);
  assert.equal((await call(orders, { token: "teste" })).data.orders.length, 2);
  const t0 = Date.now();
  assert.equal((await call(zerar, { method: "POST", token: "teste", body: { confirma: "zerar" } })).data.apagados.orders, 2);
  assert.deepEqual((await call(zerar, { token: "teste" })).data, { orders: 0, open: 0, customers: 0, credit: 0 });
  const s = (await call(config, { token: "teste" })).data.settings;
  assert.equal(s.minOrder, 7); assert.equal(s.drivers[0].pin, "1234"); assert.ok(s.resetAt >= t0);
  assert.equal((await call(config)).data.settings.resetAt, s.resetAt);
  const copy = (await db.query("SELECT data FROM delivery_backups")).rows[0].data;
  assert.equal(copy.orders.length, 2); assert.equal(copy.orders[0].customer.name, "Ana"); assert.equal(copy.credits.length, 1);
  assert.equal((await call(orders, { query: { primeiro: "88999990001" } })).data.eligible, true);
  assert.equal((await pedir()).data.id, 1);
});
