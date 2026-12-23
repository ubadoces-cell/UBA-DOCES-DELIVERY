import test from "node:test";
import assert from "node:assert/strict";
import { COMBO_GROUP, DEFAULT_SETTINGS, buildOrder, normalizeSettings } from "../shared/store.js";

const customer = { name: "Ana", phone: "(88) 9 9999-0000", street: "Rua A", number: "10", bairro: "Centro", location: { lat: -5.14, lng: -38.09, acc: 10 } };
const combo = { id: "combo_casal", group: "combos", cobertura: "Combo Casal", price: 1, promo: 20, combo: [{ id: "pistache_nutella", qty: 2 }, { id: "chocolate_doce", qty: 1 }], available: true };
const make = (c = {}, menu = DEFAULT_SETTINGS.menu) => normalizeSettings({ ...DEFAULT_SETTINGS, fees: [], groups: [COMBO_GROUP, ...DEFAULT_SETTINGS.groups], menu: [{ ...combo, ...c }, ...menu] });
const order = (s, qty = 2) => buildOrder(s, { customer, items: [{ id: "combo_casal", qty }], payment: { method: "pix" } });

test("preço real é a soma dos sabores e o pedido cobra o preço do combo", () => {
  const s = make();
  assert.equal(s.menu[0].price, 25);
  assert.equal(s.menu[0].promo, 20);
  const { errors, order: o } = order(s);
  assert.deepEqual(errors, []);
  assert.equal(o.subtotal, 40);
  assert.equal(o.items[0].name, "Combo Casal (2× Pistache + Nutella, 1× Chocolate 50% Cacau + Doce de leite)");
});
test("sem preço menor que o real não há desconto", () => {
  assert.equal(make({ promo: 25 }).menu[0].promo, 0);
});
test("sabor esgotado tira o combo do ar, e ele volta sozinho mesmo depois de salvar", () => {
  const off = DEFAULT_SETTINGS.menu.map((m) => (m.id === "chocolate_doce" ? { ...m, available: false } : m));
  const s = make({}, off);
  assert.equal(s.menu[0].available, false);
  assert.match(order(s).errors[0], /Combo Casal está esgotado/);
  const back = normalizeSettings({ ...s, menu: s.menu.map((m) => (m.id === "chocolate_doce" ? { ...m, available: true } : m)) });
  assert.equal(back.menu[0].available, true);
  assert.equal(make({ on: false }).menu[0].available, false);
});
test("combo com sabor que não existe mais não vende, e o limite conta os alfajores de dentro", () => {
  assert.equal(make({ combo: [{ id: "sumiu", qty: 1 }, { id: "chocolate_doce", qty: 1 }] }).menu[0].available, false);
  assert.match(order(make(), 101).errors.join(), /300 alfajores/);
});

// ---------- super promocional ----------
const { PGlite } = await import("@electric-sql/pglite");
const { useDatabaseForDev } = await import("../server/database.js");
const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET = "teste";
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const call = (handler, { method = "GET", body = {}, query = {}, token = null }) => new Promise((resolve) => {
  const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
  handler({ method, query, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
});
const buy = (phone, items) => call(orders, { method: "POST", body: { customer: { ...customer, phone }, items, payment: { method: "pix" } } });

test("super promocional: 1 por cliente e só na primeira compra", async () => {
  const flavors = DEFAULT_SETTINGS.menu;
  await call(config, { method: "PUT", token: "teste", body: { mode: "aberto", groups: [COMBO_GROUP, ...DEFAULT_SETTINGS.groups], menu: [{ ...combo, super: true }, { ...combo, id: "combo_b", cobertura: "Combo B", super: true }, ...flavors] } });
  const one = [{ id: "combo_casal", qty: 1 }];
  assert.match((await buy("88999990001", [{ id: "combo_casal", qty: 2 }])).data.error, /1 por cliente/);
  assert.match((await buy("88999990001", [...one, { id: "combo_b", qty: 1 }])).data.error, /1 por cliente/);
  assert.equal((await buy("88999990001", one)).code, 201);
  assert.match((await buy("(88) 9 9999-0001", one)).data.error, /primeira compra/);
  assert.equal((await buy("88999990001", [{ id: "chocolate_doce", qty: 1 }])).code, 201); // o resto do cardápio segue normal
  assert.equal((await buy("88999990002", [{ id: "chocolate_doce", qty: 1 }])).code, 201);
  assert.match((await buy("88999990002", one)).data.error, /primeira compra/); // já comprou outra coisa
  assert.equal((await call(orders, { query: { primeiro: "88999990002" } })).data.first, false);
  assert.equal((await call(orders, { query: { primeiro: "88999990003" } })).data.first, true);
});

test("alfajor com super promoção: 1 unidade com desconto na 1ª compra, o resto no preço normal", async () => {
  await call(config, { method: "PUT", token: "teste", body: { menuDiff: { edit: { chocolate_doce: { promo: 5, super: true }, pistache_nutella: { promo: 6, super: true } } } } });
  const two = [{ id: "chocolate_doce", qty: 2 }, { id: "pistache_nutella", qty: 2 }];
  const a = await buy("88999990020", two);
  assert.equal(a.code, 201); // só o de maior desconto (9 -> 6), em 1 unidade
  assert.deepEqual(a.data.order.items.map((i) => i.total), [14, 15]);
  const b = await buy("88999990020", two);
  assert.equal(b.code, 201); assert.equal(b.data.order.subtotal, 32); // já comprou: preço normal, sem travar
  const c = await call(orders, { method: "POST", body: { superOk: true, customer: { ...customer, phone: "88999990020" }, items: two, payment: { method: "pix" } } });
  assert.match(c.data.error, /primeira compra/); // viu o preço promocional: avisa em vez de cobrar mais
  const d = await buy("88999990021", [{ id: "chocolate_doce", qty: 1 }]);
  assert.equal(d.data.order.items[0].price, 5); assert.equal(d.data.order.subtotal, 5);
  await call(config, { method: "PUT", token: "teste", body: { menuDiff: { edit: { chocolate_doce: { promo: 0 } } } } });
  const { settings } = (await call(config, {})).data;
  assert.equal(settings.menu.find((m) => m.id === "chocolate_doce").super, false);
});
