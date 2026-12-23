import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, buildOrder, feeFor, normalizeSettings, storeStatus, whatsappText } from "../shared/store.js";

// Testes antigos: loja sem lista de bairros (todo bairro paga a taxa padrão de R$ 5).
const s = normalizeSettings({ ...DEFAULT_SETTINGS, fees: [] });
const customer = { name: "Ana", phone: "(88) 9 9999-0000", street: "Rua A", number: "10", bairro: "Centro", location: { lat: -5.14, lng: -38.09, acc: 10 } };

test("recalcula preços no servidor e ignora preço enviado", () => {
  const { errors, order } = buildOrder(s, { customer, items: [{ id: "pistache_nutella", qty: 2, price: 0.01 }, { id: "chocolate_doce", qty: 1 }], payment: { method: "pix" } });
  assert.deepEqual(errors, []);
  assert.equal(order.subtotal, 25);
  assert.equal(order.fee, 5);
  assert.equal(order.total, 30);
});

test("recusa sabor esgotado, carrinho vazio e troco menor", () => {
  assert.match(buildOrder(s, { customer, items: [{ id: "caramelo_doce", qty: 1 }], payment: { method: "pix" } }).errors[0], /esgotado/);
  assert.match(buildOrder(s, { customer, items: [], payment: { method: "pix" } }).errors[0], /vazio/);
  const r = buildOrder(s, { customer, items: [{ id: "chocolate_doce", qty: 1 }], payment: { method: "dinheiro", needsChange: true, changeFor: 10 } });
  assert.match(r.errors[0], /troco/);
});

test("taxa por bairro e bloqueio de bairro fora da lista", () => {
  const t = normalizeSettings({ ...DEFAULT_SETTINGS, fees: [{ bairro: "Centro", fee: 3 }], allowOtherBairro: false });
  assert.equal(feeFor(t, "centro"), 3);
  assert.equal(feeFor(t, "Outro"), null);
});

test("horário de Limoeiro (UTC-3)", () => {
  // Terça 2026-12-22 19:00 em Fortaleza = 22:00 UTC
  assert.equal(storeStatus(s, new Date("2026-12-22T22:00:00Z")).open, true);
  // Terça 17:59 local: fechado, abre hoje 18h
  const st = storeStatus(s, new Date("2026-12-22T20:59:00Z"));
  assert.equal(st.open, false); assert.equal(st.next.label, "hoje"); assert.equal(st.next.opens, 18);
  // Domingo: fechado, abre terça
  const dom = storeStatus(s, new Date("2026-12-20T15:00:00Z"));
  assert.equal(dom.open, false); assert.equal(dom.next.label, "terça");
  assert.equal(storeStatus({ ...s, mode: "fechado" }, new Date("2026-12-22T22:00:00Z")).open, false);
});

test("mensagem do WhatsApp", () => {
  const { order } = buildOrder(s, { customer, items: [{ id: "chocolate_doce", qty: 3 }], payment: { method: "dinheiro", needsChange: true, changeFor: 50, changeVia: "pix" } });
  const msg = whatsappText(order, 7);
  assert.match(msg, /Pedido UBA Delivery #7/);
  assert.match(msg, /3x Chocolate 50% Cacau \+ Doce de leite/);
  assert.match(msg, /troco p\/ R\$ 50,00 = R\$ 24,00 no Pix \(88999990000\)/);
});

test("Pix pelo site só a partir de R$ 20 e com Asaas ligado", () => {
  const small = { customer, items: [{ id: "chocolate_doce", qty: 1 }], payment: { method: "pix_online" } };
  assert.match(buildOrder(s, small, { pixOnline: true }).errors[0], /a partir de R\$ 20,00/);
  const big = { customer, items: [{ id: "chocolate_doce", qty: 3 }], payment: { method: "pix_online" } };
  assert.deepEqual(buildOrder(s, big, { pixOnline: true }).errors, []);
  assert.match(buildOrder(s, big, { pixOnline: false }).errors[0], /indisponível/);
  const only = normalizeSettings({ ...DEFAULT_SETTINGS, onlineOnlyFrom: 50 });
  const huge = { customer, items: [{ id: "chocolate_doce", qty: 8 }], payment: { method: "dinheiro", needsChange: false } };
  assert.match(buildOrder(only, huge, { pixOnline: true }).errors[0], /pagos pelo Pix do site/);
  assert.deepEqual(buildOrder(only, huge, { pixOnline: false }).errors, []);
});

test("dinheiro pergunta troco", () => {
  const base = { customer, items: [{ id: "chocolate_doce", qty: 1 }] };
  assert.match(buildOrder(s, { ...base, payment: { method: "dinheiro" } }).errors[0], /precisar de troco/);
  assert.match(buildOrder(s, { ...base, payment: { method: "dinheiro", needsChange: true } }).errors[0], /para quanto/);
  const ok = buildOrder(s, { ...base, payment: { method: "dinheiro", needsChange: true, changeFor: 20 } });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.order.payment.change, 8);
  assert.equal(ok.order.payment.changeVia, "dinheiro");
});

test("entregadores: PIN válido, sem repetir, e PIN fora da config pública", async () => {
  const { publicSettings } = await import("../shared/store.js");
  const t = normalizeSettings({ ...DEFAULT_SETTINGS, drivers: [
    { name: "Zé", pin: "1234" }, { name: "Zé", pin: "5678" }, { name: "Curto", pin: "12" }, { name: "Repetido", pin: "1234" },
  ] });
  assert.deepEqual(t.drivers.map((d) => d.id), ["ze", "ze-2"]);
  assert.ok(publicSettings(t).drivers.every((d) => !("pin" in d)));
});

test("o que o entregador cobra na porta", async () => {
  const { collectInfo } = await import("../shared/store.js");
  const base = { customer, items: [{ id: "chocolate_doce", qty: 2 }] };
  const troco = buildOrder(s, { ...base, payment: { method: "dinheiro", needsChange: true, changeFor: 50 } }).order;
  assert.equal(collectInfo(troco).text, "Cobrar R$ 19,00 em dinheiro · levar troco de R$ 31,00");
  const pago = { total: 30, payment: { method: "pix_online" }, pix: { status: "pago" } };
  assert.equal(collectInfo(pago).kind, "pago");
  assert.match(collectInfo({ total: 30, payment: { method: "cartao" } }).text, /cartão/);
});

test("token do entregador assina e expira", async () => {
  process.env.DELIVERY_ADMIN_SECRET = "segredo";
  const { driverToken, readDriverToken } = await import("../server/driver-auth.js");
  const token = driverToken("ze");
  assert.equal(readDriverToken({ headers: { authorization: `Bearer ${token}` } }), "ze");
  const forged = token.replace(/^[^.]+/, Buffer.from(JSON.stringify({ d: "outro", e: Date.now() + 1e6 })).toString("base64url"));
  assert.throws(() => readDriverToken({ headers: { authorization: `Bearer ${forged}` } }), /PIN/);
});

import { compareAddress } from "../server/geocheck.js";
import { cleanLocation, mapsUrl } from "../shared/store.js";

test("GPS: limpa coordenadas e monta link do mapa pelo ponto", () => {
  assert.equal(cleanLocation({ lat: "x", lng: 1 }), null);
  assert.equal(cleanLocation({ lat: 0, lng: 0 }), null);
  const l = cleanLocation({ lat: -5.1456789123, lng: -38.0987654321, acc: 12.4 });
  assert.deepEqual(l, { lat: -5.145679, lng: -38.098765, acc: 12 });
  assert.match(mapsUrl({ location: l }), /query=-5\.145679,-38\.098765$/);
  assert.match(mapsUrl({ street: "Rua A", number: "1", bairro: "Centro" }), /Limoeiro/);
});

test("GPS: confere automaticamente com o endereço digitado", () => {
  const c = { street: "Rua Cândido Olímpio de Freitas", bairro: "Centro" };
  assert.equal(compareAddress(c, { road: "Rua Candido Olimpio de Freitas", suburb: "Centro", city: "Limoeiro do Norte" }).status, "confere");
  assert.equal(compareAddress(c, { road: "Rua Coronel Malveira", suburb: "Centro", city: "Limoeiro do Norte" }).status, "rua_diferente");
  assert.equal(compareAddress(c, { road: "Avenida Dom Aureliano Matos", suburb: "Luiz Alves", city: "Limoeiro do Norte" }).status, "diferente");
  assert.equal(compareAddress(c, { suburb: "Centro", city: "Limoeiro do Norte" }).status, "bairro_confere");
  assert.equal(compareAddress(c, { road: "Rua X", city: "Russas" }).status, "diferente");
  assert.equal(compareAddress(c, null).status, "nao_conferido");
});

test("sem localização fixa o pedido não passa", () => {
  const sem = { ...customer, location: null };
  assert.match(buildOrder(s, { customer: sem, items: [{ id: "chocolate_doce", qty: 1 }], payment: { method: "pix" } }).errors[0], /localização/);
});

// ---------- Áreas e taxas de entrega (bairros com mínimo e ativo/inativo) ----------
import { applyFeeRules, bairroMin, findBairro } from "../shared/store.js";
import { withDefaultFees } from "../server/settings.js";

const lim = normalizeSettings(DEFAULT_SETTINGS);
const pedido = (bairro, qty, extra = {}) => buildOrder(extra.settings || lim, {
  customer: { ...customer, bairro }, items: [{ id: "chocolate_doce", qty }], payment: { method: "pix" },
});

test("lista padrão: 57 bairros de Limoeiro, ativos só com taxa, com mínimo e taxa", () => {
  assert.equal(lim.fees.length, 57);
  assert.ok(lim.fees.every((f) => f.active === (f.fee > 0)));
  const arraial = lim.fees.find((f) => f.bairro === "ARRAIAL");
  assert.deepEqual(arraial, { bairro: "ARRAIAL", fee: 4.99, min: 19.99, active: true });
  assert.ok(lim.fees.some((f) => f.bairro === "BROTALÂNDIA") && lim.fees.some((f) => f.bairro === "BROTOLÂNDIA"));
  assert.equal(lim.freeDelivery, false);
  assert.equal(lim.feeDiscount, 0);
});

test("normalize: entradas antigas { bairro, fee } viram mínimo 0 e ativas", () => {
  const t = normalizeSettings({ fees: [{ bairro: "Centro", fee: 3 }, { bairro: "Arraial", fee: 5, min: 20, active: false }, { bairro: "centro", fee: 9 }] });
  assert.deepEqual(t.fees, [
    { bairro: "Centro", fee: 3, min: 0, active: true },
    { bairro: "Arraial", fee: 5, min: 20, active: false },
  ]);
  assert.equal(normalizeSettings({ feeDiscount: 150 }).feeDiscount, 100);
  assert.equal(normalizeSettings({ feeDiscount: -3 }).feeDiscount, 0);
  assert.equal(normalizeSettings({ feeDiscount: "abc" }).feeDiscount, 0);
});

test("bairro inativo bloqueia o pedido; nome sem acento e minúsculo também casa", () => {
  assert.equal(feeFor(lim, "joao xxiii"), 1.99);
  assert.equal(findBairro(lim, "córrego de areia").bairro, "CÓRREGO DE AREIA");
  const off = normalizeSettings({ ...DEFAULT_SETTINGS, fees: DEFAULT_SETTINGS.fees.map((f) => (f.bairro === "CENTRO" ? { ...f, active: false } : f)) });
  assert.equal(feeFor(off, "Centro"), null);
  const r = pedido("centro", 2, { settings: off });
  assert.match(r.errors.join(" "), /não estamos entregando no bairro CENTRO/);
  // Bairro inativo não passa nem digitado como "outro bairro".
  assert.equal(off.allowOtherBairro, true);
  assert.equal(feeFor(off, "CENTRO"), null);
  // Fora da lista: taxa padrão se aceitar outro bairro, senão bloqueia.
  assert.equal(feeFor(lim, "Bairro Novo"), lim.defaultFee);
  assert.equal(feeFor({ ...lim, allowOtherBairro: false }, "Bairro Novo"), null);
});

test("pedido mínimo por bairro (ARRAIAL R$ 19,99) e o mínimo geral continua valendo", () => {
  const pouco = pedido("Arraial", 2); // R$ 14,00
  assert.deepEqual(pouco.errors, ["No bairro ARRAIAL o pedido mínimo é R$ 19,99."]);
  const ok = pedido("Arraial", 3); // R$ 21,00
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.order.fee, 4.99);
  assert.equal(ok.order.total, 25.99);
  assert.equal(ok.order.customer.bairro, "ARRAIAL");
  assert.equal(bairroMin(lim, "centro"), 0);
  assert.deepEqual(pedido("Centro", 1).errors, []);
  const geral = normalizeSettings({ ...DEFAULT_SETTINGS, minOrder: 30 });
  assert.match(pedido("Centro", 1, { settings: geral }).errors[0], /O pedido mínimo é R\$ 30,00/);
});

test("frete grátis e desconto na taxa", () => {
  const free = normalizeSettings({ ...DEFAULT_SETTINGS, freeDelivery: true, feeDiscount: 50 });
  assert.equal(feeFor(free, "ARRAIAL"), 0);
  assert.equal(feeFor(free, "Bairro Novo"), 0);
  assert.equal(pedido("Arraial", 3, { settings: free }).order.total, 21);
  const desc = normalizeSettings({ ...DEFAULT_SETTINGS, feeDiscount: 10 });
  assert.equal(feeFor(desc, "ARRAIAL"), 4.49); // 4,99 - 10% = 4,491 → 4,49
  assert.equal(feeFor(desc, "TOMÉ"), 18);
  assert.equal(feeFor(desc, "Bairro Novo"), 4.5);
  assert.equal(applyFeeRules({ feeDiscount: 100 }, 7.5), 0);
  assert.equal(applyFeeRules({ feeDiscount: 0 }, 7.5), 7.5);
});

test("servidor: lista de bairros vazia no banco usa a lista padrão; o resto fica como está", async () => {
  const stored = { whatsapp: "5588999990000", fees: [], minOrder: 12 };
  const t = normalizeSettings(withDefaultFees(stored));
  assert.equal(t.fees.length, 57);
  assert.equal(t.whatsapp, "5588999990000");
  assert.equal(t.minOrder, 12);
  assert.deepEqual(stored.fees, []); // não mexe no objeto salvo
  const mine = { fees: [{ bairro: "Centro", fee: 2 }] };
  assert.equal(withDefaultFees(mine), mine);
  assert.equal(normalizeSettings(withDefaultFees(mine)).fees.length, 1);

  // loadSettings de ponta a ponta com um banco falso.
  const { loadSettings } = await import("../server/settings.js");
  const fake = { query: async (q) => (q.startsWith("SELECT data") ? [{ data: stored, updated_at: "2026-12-20" }] : []) };
  const { settings } = await loadSettings(fake);
  assert.equal(settings.fees.length, 57);
  assert.equal(settings.minOrder, 12);
});

// ---- frete grátis no 1º pedido ----
const promoCustomer = { ...customer, bairro: "Centro" };
const promoSettings = normalizeSettings({ ...DEFAULT_SETTINGS, fees: [{ bairro: "Centro", fee: 4, min: 0, active: true }, { bairro: "Longe", fee: 6, min: 30, active: true }] });
const promoInput = (extra = {}, c = promoCustomer) => ({ customer: c, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" }, ...extra });

test("frete grátis no 1º pedido: padrão ligado e zera a taxa só com aceite + elegível", async () => {
  const { PROMO_FIRST, PROMO_FIRST_LABEL } = await import("../shared/store.js");
  assert.equal(promoSettings.firstOrderFree, true);
  const ok = buildOrder(promoSettings, promoInput({ promo: PROMO_FIRST }), { firstOrder: true });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.order.fee, 0); assert.equal(ok.order.total, 14); assert.equal(ok.order.promo, PROMO_FIRST_LABEL);
  // sem aceite, ou já pediu antes, ou loja desligou: taxa normal e sem erro
  for (const [input, opts, st] of [
    [promoInput(), { firstOrder: true }, promoSettings],
    [promoInput({ promo: PROMO_FIRST }), { firstOrder: false }, promoSettings],
    [promoInput({ promo: PROMO_FIRST }), { firstOrder: true }, { ...promoSettings, firstOrderFree: false }],
    [promoInput({ promo: "outra" }), { firstOrder: true }, promoSettings],
  ]) {
    const r = buildOrder(st, input, opts);
    assert.deepEqual(r.errors, []); assert.equal(r.order.fee, 4); assert.equal(r.order.total, 18); assert.equal(r.order.promo, "");
  }
});

test("frete grátis no 1º pedido não ignora mínimo do bairro nem bairro inativo", async () => {
  const { PROMO_FIRST } = await import("../shared/store.js");
  const longe = { ...promoCustomer, bairro: "Longe" };
  assert.match(buildOrder(promoSettings, promoInput({ promo: PROMO_FIRST }, longe), { firstOrder: true }).errors[0], /mínimo/);
  const off = normalizeSettings({ ...promoSettings, fees: [{ bairro: "Centro", fee: 4, active: false }] });
  assert.match(buildOrder(off, promoInput({ promo: PROMO_FIRST }), { firstOrder: true }).errors[0], /não estamos entregando/);
});

test("normalizeSettings: firstOrderFree mescla com o padrão e respeita o desligado", () => {
  assert.equal(normalizeSettings({}).firstOrderFree, true);
  assert.equal(normalizeSettings({ firstOrderFree: false }).firstOrderFree, false);
});

test("phoneKey reconhece o mesmo WhatsApp com 55, máscara e 9 extra", async () => {
  const { phoneKey } = await import("../shared/store.js");
  assert.equal(phoneKey("(88) 9 9999-0000"), phoneKey("+55 88 99999-0000"));
  assert.equal(phoneKey("88 9999-0000"), phoneKey("88999990000"));
  assert.equal(phoneKey("123"), "");
});

test("desconto no sabor: cobra o preço com desconto, que só vale se for menor que o normal", () => {
  const menu = DEFAULT_SETTINGS.menu.map((m) => ({ ...m, promo: { pistache_nutella: 7.5, chocolate_doce: 9 }[m.id] }));
  const st = normalizeSettings({ ...DEFAULT_SETTINGS, fees: [], menu });
  assert.equal(st.menu.find((m) => m.id === "pistache_nutella").promo, 7.5);
  assert.equal(st.menu.find((m) => m.id === "chocolate_doce").promo, 0);
  const { errors, order } = buildOrder(st, { customer, items: [{ id: "pistache_nutella", qty: 2 }, { id: "chocolate_doce", qty: 1 }], payment: { method: "pix" } });
  assert.deepEqual(errors, []);
  assert.equal(order.items[0].price, 7.5);
  assert.equal(order.subtotal, 22);
  assert.equal(order.total, 27);
});
