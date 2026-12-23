import test from "node:test";
import assert from "node:assert/strict";
import { COMBO_GROUP, DEFAULT_SETTINGS, normalizeSettings } from "../shared/store.js";
import { mergeMenu } from "../server/settings.js";

const base = normalizeSettings(DEFAULT_SETTINGS);
const combo = { id: "c_a", group: "combos", cobertura: "Combo A", recheio: "", price: 1, promo: 10, combo: [{ id: "chocolate_doce", qty: 2 }], on: true };

test("tela antiga salvando um sabor não apaga combo nem preço salvos em outro aparelho", () => {
  const one = normalizeSettings(mergeMenu(base, { menuDiff: { add: [combo], first: true, groups: [COMBO_GROUP] } }));
  assert.equal(one.menu[0].id, "c_a"); assert.equal(one.groups[0].id, "combos"); assert.equal(one.menu.length, base.menu.length + 1);
  const two = normalizeSettings(mergeMenu(one, { menuDiff: { edit: { chocolate_doce: { price: 8 } } } }));
  const three = normalizeSettings(mergeMenu(two, { menuDiff: { edit: { pistache_nutella: { available: false } } } }));
  assert.equal(three.menu[0].price, 16);
  assert.equal(three.menu.find((m) => m.id === "chocolate_doce").price, 8);
  assert.equal(three.menu.find((m) => m.id === "pistache_nutella").available, false);
});
test("apagar tira só o pedido, e item repetido não entra duas vezes", () => {
  const s = normalizeSettings(mergeMenu(base, { menuDiff: { remove: ["chocolate_doce"], add: [base.menu[0]] } }));
  assert.equal(s.menu.length, base.menu.length - 1);
  assert.deepEqual(mergeMenu(base, { mode: "fechado" }).menu, base.menu);
});
