import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { driverFreshness, googleMapsLink, initials, mapDrivers, mapOrders, sinceText } from "../map-utils.js";
import { cleanDriverLocation } from "../server/locations.js";

const NOW = new Date("2026-12-22T22:00:00Z").getTime();
const ago = (min) => new Date(NOW - min * 60000).toISOString();

test("mapa: entregador ao vivo, parado (cinza) e escondido depois de 12 h", () => {
  assert.equal(driverFreshness(ago(1), NOW), "live");
  assert.equal(driverFreshness(ago(5), NOW), "stale");
  assert.equal(driverFreshness(ago(13 * 60), NOW), "hidden");
  assert.equal(driverFreshness("lixo", NOW), "hidden");
  assert.equal(sinceText(ago(0.2), NOW), "agora");
  assert.equal(sinceText(ago(7), NOW), "há 7 min");
  assert.equal(sinceText(ago(125), NOW), "há 2h05");
  const list = mapDrivers([
    { id: "a", lat: -5.1, lng: -38.1, updatedAt: ago(1) },
    { id: "b", lat: -5.1, lng: -38.1, updatedAt: ago(10) },
    { id: "c", lat: -5.1, lng: -38.1, updatedAt: ago(800) },
    { id: "d", lat: 0, lng: 0, updatedAt: ago(1) },
  ], NOW);
  assert.deepEqual(list.map((d) => [d.id, d.freshness]), [["a", "live"], ["b", "stale"]]);
});

test("mapa: só pedidos em andamento com o ponto fixo do cliente", () => {
  const loc = { lat: -5.14, lng: -38.09 };
  const orders = [
    { id: 1, status: "novo", customer: { location: loc } },
    { id: 2, status: "saiu", customer: { location: loc } },
    { id: 3, status: "entregue", customer: { location: loc } },
    { id: 4, status: "confirmado", customer: { location: null } },
    { id: 5, status: "preparando", customer: {} },
  ];
  assert.deepEqual(mapOrders(orders).map((o) => o.id), [1, 2]);
  assert.equal(googleMapsLink(-5.1, -38.2), "https://www.google.com/maps/search/?api=1&query=-5.1,-38.2");
  assert.equal(initials("Zé da Moto"), "ZD");
  assert.equal(initials(""), "?");
});

test("localização do entregador: limpa o ponto enviado", () => {
  assert.equal(cleanDriverLocation({ lat: "x", lng: 2 }), null);
  assert.equal(cleanDriverLocation({ lat: 91, lng: 2 }), null);
  assert.deepEqual(cleanDriverLocation({ lat: -5.1234567, lng: -38.7654321, acc: 8.6 }), { lat: -5.123457, lng: -38.765432, acc: 9 });
});

// Fluxo completo com Postgres em memória: entregador manda a posição e só o painel vê.
test("API: entregador manda localização e o painel recebe em /api/orders", async () => {
  process.env.DELIVERY_ADMIN_SECRET = "segredo";
  const { useDatabaseForDev } = await import("../server/database.js");
  const db = new PGlite();
  useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
  const call = async (handler, { method, body, auth, query = {} }) => {
    let status = 0; let out = null;
    const res = { setHeader() {}, status(c) { status = c; return res; }, json(d) { out = d; return res; } };
    await handler({ method, body, query, headers: auth ? { authorization: `Bearer ${auth}` } : {}, socket: {} }, res);
    return { status, out };
  };
  const config = (await import("../api/config.js")).default;
  const driver = (await import("../api/driver.js")).default;
  const orders = (await import("../api/orders.js")).default;

  await call(config, { method: "PUT", auth: "segredo", body: { drivers: [{ name: "Zé", pin: "1234" }] } });
  const login = await call(driver, { method: "POST", body: { pin: "1234" } });
  assert.equal(login.status, 200);
  const token = login.out.token;

  assert.equal((await call(driver, { method: "PATCH", auth: token, body: { action: "local", lat: "abc", lng: 1 } })).status, 422);
  const sent = await call(driver, { method: "PATCH", auth: token, body: { action: "local", lat: -5.15, lng: -38.1, acc: 12 } });
  assert.equal(sent.status, 200);
  await call(driver, { method: "PATCH", auth: token, body: { action: "local", lat: -5.16, lng: -38.11, acc: 5 } });

  const admin = await call(orders, { method: "GET", auth: "segredo", query: { days: "1" } });
  assert.equal(admin.status, 200);
  assert.equal(admin.out.drivers.length, 1);
  assert.equal(admin.out.drivers[0].name, "Zé");
  assert.equal(admin.out.drivers[0].lat, -5.16);
  assert.equal(admin.out.drivers[0].acc, 5);

  // Sem a senha do painel, nada de localização.
  assert.equal((await call(orders, { method: "GET", auth: token })).status, 401);

  // Saiu do app: some do mapa.
  await call(driver, { method: "PATCH", auth: token, body: { action: "localDesligar" } });
  assert.equal((await call(orders, { method: "GET", auth: "segredo" })).out.drivers.length, 0);
  await db.close();
});
