import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { ensureSchema, useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
let corrida = true;
const sql = {
  query: async (text, params) => {
    if (corrida && text.includes("delivery_orders")) { corrida = false; throw Object.assign(new Error("duplicate key"), { code: "23505" }); }
    return (await db.query(text, params)).rows;
  },
};
useDatabaseForDev(sql);
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: passos } = await import("../api/passos.js");
function call({ method = "GET", body = {}, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    passos({ method, query: {}, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  });
}

test("duas aberturas criando as tabelas ao mesmo tempo não dão erro", async () => {
  await ensureSchema(sql);
  assert.equal(corrida, false);
});
test("conta as etapas por dia e só a Central vê", async () => {
  for (const passo of ["abriu", "abriu", "sacola"]) assert.equal((await call({ method: "POST", body: { passo } })).code, 200);
  assert.equal((await call({ method: "POST", body: { passo: "qualquer" } })).code, 400);
  assert.equal((await call()).code, 401);
  await db.query("INSERT INTO delivery_steps VALUES((NOW() AT TIME ZONE 'America/Fortaleza')::date - 2, 'abriu', 5), ((NOW() AT TIME ZONE 'America/Fortaleza')::date - 30, 'abriu', 90)");
  const { data } = await call({ token: "teste" });
  assert.deepEqual(data.passos, { abriu: { today: 2, week: 7 }, sacola: { today: 1, week: 1 } });
});
