import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, buildOrder, feeFor, normalizeSettings, storeStatus, whatsappText } from "../shared/store.js";

const s = normalizeSettings(DEFAULT_SETTINGS);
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
