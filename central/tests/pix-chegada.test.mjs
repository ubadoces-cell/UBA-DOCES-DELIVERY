import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";
import { STORE_PIX } from "../server/settings.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: driver } = await import("../api/driver.js");
const { default: track } = await import("../api/track.js");
function call(handler, { method = "GET", query = {}, body = {}, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  });
}

test("o Pix da loja só aparece com o entregador na porta e some depois de pago", async () => {
  await call(config, { method: "PUT", token: "teste", body: { mode: "aberto", drivers: [{ name: "Zé", pin: "1234" }] } });
  assert.equal((await call(config)).data.settings.pixKey, "");
  assert.equal((await call(config, { token: "teste" })).data.settings.pixKey, STORE_PIX);
  const ze = (await call(driver, { method: "POST", body: { pin: "1234" } })).data;
  const o = (await call(orders, { method: "POST", body: { customer: { name: "Ana", phone: "88999990111", street: "Rua A", number: "1", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } }, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" } } })).data;
  const pix = async () => (await call(track, { query: { id: o.id, t: o.token } })).data.storePix;
  const dr = (action, extra = {}) => call(driver, { method: "PATCH", token: ze.token, body: { id: o.id, action, ...extra } });
  assert.equal(await pix(), "");
  await call(orders, { method: "PATCH", token: "teste", body: { id: o.id, action: "atribuir", driverId: ze.driver.id } });
  await call(orders, { method: "PATCH", token: "teste", body: { id: o.id, status: "saiu" } });
  await dr("aceitar");
  assert.equal(await pix(), ""); // a caminho: ainda não
  assert.equal((await dr("cheguei")).code, 200);
  assert.equal(await pix(), STORE_PIX);
  await call(track, { method: "POST", body: { id: o.id, t: o.token, action: "paguei" } });
  assert.equal(await pix(), STORE_PIX);
  await db.query(`UPDATE delivery_orders SET pay_stage='confirmado' WHERE id=$1`, [o.id]);
  assert.equal(await pix(), "");
});
