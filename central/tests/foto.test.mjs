import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";
import { DEFAULT_SETTINGS, normalizeSettings } from "../shared/store.js";

const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
const { default: foto } = await import("../api/foto.js");
const { default: config } = await import("../api/config.js");
function call(handler, { method = "GET", body = {}, query = {}, token = null } = {}) {
  return new Promise((resolve) => {
    const res = {
      headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; },
      json(d) { resolve({ code: this.code, data: d }); return this; }, end(d) { resolve({ code: this.code, data: d, headers: this.headers }); },
    };
    handler({ method, query, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  });
}
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]);

test("foto do sabor: só a Central envia, qualquer um vê", async () => {
  assert.equal((await call(foto, { method: "POST", body: { data: jpg.toString("base64") } })).code, 401);
  assert.equal((await call(foto, { method: "POST", token: "teste", body: { data: Buffer.alloc(500, 1).toString("base64") } })).code, 400);
  assert.equal((await call(foto, { method: "POST", token: "teste", body: { data: Buffer.concat([jpg, Buffer.alloc(1_500_000)]).toString("base64") } })).code, 413);
  const { code, data } = await call(foto, { method: "POST", token: "teste", body: { data: jpg.toString("base64") } });
  assert.equal(code, 201);
  const id = new URL(data.img, "http://x").searchParams.get("id");
  const seen = await call(foto, { query: { id } });
  assert.equal(seen.code, 200);
  assert.equal(seen.headers["Content-Type"], "image/jpeg");
  assert.deepEqual(Buffer.from(seen.data), jpg);
  assert.equal((await call(foto, { query: { id: "naoexiste1" } })).code, 404);
  // Sabor novo com essa foto entra no cardápio público.
  const menu = [...DEFAULT_SETTINGS.menu, { id: "limao_doce", group: "novos", cobertura: "Limão", recheio: "Doce de leite", price: 8, img: data.img, available: true }];
  const groups = [...DEFAULT_SETTINGS.groups, { id: "novos", title: "Novidades", sub: "" }];
  assert.equal((await call(config, { method: "PUT", token: "teste", body: { menu, groups } })).code, 200);
  const pub = (await call(config)).data.settings;
  assert.equal(pub.menu.find((m) => m.id === "limao_doce").img, data.img);
  assert.ok(pub.groups.some((g) => g.id === "novos"));
});
test("foto de endereço estranho cai na logo", () => {
  for (const img of ["https://site.com/x.jpg", "/api/foto?id=abc\"onerror=1", "/api/orders"]) {
    const s = normalizeSettings({ ...DEFAULT_SETTINGS, menu: [{ ...DEFAULT_SETTINGS.menu[0], img }] });
    assert.equal(s.menu[0].img, "/assets/img/logo.png");
  }
});
