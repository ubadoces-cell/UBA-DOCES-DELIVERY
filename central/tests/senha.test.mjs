import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: senha } = await import("../api/senha.js");
function call(handler, { method = "GET", body = {}, token = null, ip = "1.1.1.1" } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query: {}, body, headers: { "x-real-ip": ip, ...(token ? { authorization: `Bearer ${token}` } : {}) } }, res);
  });
}
const change = (token, atual, nova) => call(senha, { method: "POST", token, body: { atual, nova } });

test("trocar a senha: a antiga para de valer e no banco só fica o hash", async () => {
  assert.equal((await call(orders, { token: "teste" })).code, 200);
  assert.equal((await change(null, "teste", "bolo-2026")).code, 401);
  assert.equal((await change("teste", "errada", "bolo-2026")).code, 400);
  for (const ruim of ["abc", "123456", "aaaaaa", "com espaço", "maçã-doce", "teste"]) assert.equal((await change("teste", "teste", ruim)).code, 400, ruim);
  assert.equal((await change("teste", "teste", "Bolo-2026")).code, 200);
  assert.equal((await call(orders, { token: "teste" })).code, 401);
  assert.equal((await call(orders, { token: "bolo-2026" })).code, 200);
  assert.equal((await call(orders, { token: "Bolo-2026" })).code, 200);
  assert.equal((await call(config, { method: "PUT", token: "teste", body: {} })).code, 401);
  assert.ok((await call(config, { token: "bolo-2026" })).data.settings.frete);
  assert.equal(JSON.stringify((await db.query("SELECT * FROM delivery_admin")).rows).includes("bolo"), false);
});

test("esqueceu: mudar a senha no Vercel faz a do Vercel valer de novo", async () => {
  process.env.DELIVERY_ADMIN_SECRET = "resgate";
  assert.equal((await call(orders, { token: "bolo-2026", ip: "2.2.2.2" })).code, 401);
  assert.equal((await call(orders, { token: "resgate", ip: "2.2.2.2" })).code, 200);
});

test("muitas senhas erradas bloqueiam só aquele aparelho, também na leitura da configuração", async () => {
  for (let i = 0; i < 10; i += 1) await call(i % 2 ? orders : config, { token: `chute${i}`, ip: "9.9.9.9" });
  assert.equal((await call(orders, { token: "resgate", ip: "9.9.9.9" })).code, 429);
  assert.equal((await call(config, { token: "resgate", ip: "9.9.9.9" })).code, 429);
  assert.equal((await call(orders, { token: "resgate", ip: "3.3.3.3" })).code, 200);
  assert.equal((await call(config, { ip: "9.9.9.9" })).code, 200); // cliente comum continua abrindo a loja
});
