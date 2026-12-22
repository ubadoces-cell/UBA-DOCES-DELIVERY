import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const db = new PGlite();
let pushQuebrado = false;
const sql = {
  query: async (text, params) => {
    if (pushQuebrado && text.includes("delivery_push_")) throw new Error("banco dos avisos fora do ar");
    return (await db.query(text, params)).rows;
  },
};
useDatabaseForDev(sql);
process.env.DELIVERY_ADMIN_SECRET = "teste";
delete process.env.DELIVERY_VAPID_PUBLIC;
delete process.env.DELIVERY_VAPID_PRIVATE;
const { default: orders } = await import("../api/orders.js");
const { default: config } = await import("../api/config.js");
const { default: push } = await import("../api/push.js");
const { default: senha } = await import("../api/senha.js");
const { alertNewOrder, publicKey, saveSubscription, sendTo, useSenderForTests } = await import("../server/push.js");

// Nenhum aviso sai para a internet: o envio é de mentira.
let enviados = [];
let falha = () => null;
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };
useSenderForTests(async (subscription, body, options) => {
  const erro = falha(subscription.endpoint);
  if (erro) throw erro;
  enviados.push({ endpoint: subscription.endpoint, payload: JSON.parse(body), options });
});

function call(handler, { method = "GET", body = {}, token = null } = {}) {
  return new Promise((resolve) => {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ code: this.code, data: d }); return this; } };
    handler({ method, query: {}, body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
  });
}
const post = (body, token = "teste") => call(push, { method: "POST", token, body });
const aparelho = (n, host = "fcm.googleapis.com") => ({ endpoint: `https://${host}/fcm/send/${n}`, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } });
const total = async () => (await db.query("SELECT COUNT(*)::int AS n FROM delivery_push_subs")).rows[0].n;
const pedir = () => call(orders, { method: "POST", body: { customer: { name: "Mariana", phone: "88999990001", street: "Rua Secreta", number: "77", bairro: "CENTRO", location: { lat: -5.14, lng: -38.09 } }, items: [{ id: "chocolate_doce", qty: 2 }], payment: { method: "pix" } } });
test.before(async () => { await call(config, { method: "PUT", token: "teste", body: { mode: "aberto", minOrder: 7 } }); });
const limpar = async () => { await db.query("DELETE FROM delivery_push_subs"); enviados = []; falha = () => null; };
const assentar = () => new Promise((r) => setTimeout(r, 100));

test("só quem tem a senha mexe nos avisos", async () => {
  for (const token of [null, "errada"]) {
    assert.equal((await call(push, { token })).code, 401);
    for (const action of ["ligar", "desligar", "testar"]) assert.equal((await post({ action, subscription: aparelho(1), endpoint: aparelho(1).endpoint }, token)).code, 401);
  }
  assert.equal(await total(), 0);
});

test("a chave é criada uma vez e não muda", async () => {
  const [a, b] = await Promise.all([publicKey(sql), publicKey(sql)]);
  assert.equal(a, b);
  assert.equal((await call(push, { token: "teste" })).data.key, a);
  assert.equal(Buffer.from(a, "base64url").length, 65);
  assert.equal((await db.query("SELECT * FROM delivery_push_keys")).rows.length, 1);
});

test("recusa inscrição estranha e guarda no máximo 20", async () => {
  const ok = aparelho(1);
  const ruins = [null, {}, { ...ok, endpoint: "http://fcm.googleapis.com/x" }, aparelho(1, "exemplo.com"), aparelho(1, "fcm.googleapis.com.exemplo.com"),
    aparelho(1, "xpush.apple.com"), aparelho(1, "localhost"), { ...ok, endpoint: `https://fcm.googleapis.com/${"x".repeat(1000)}` },
    { ...ok, keys: { p256dh: "", auth: ok.keys.auth } }, { ...ok, keys: { p256dh: ok.keys.p256dh, auth: "com espaço!" } }, { endpoint: ok.endpoint }];
  for (const subscription of ruins) assert.equal((await post({ action: "ligar", subscription })).code, 400, JSON.stringify(subscription));
  assert.equal((await post({ action: "testar" })).code, 400);
  assert.equal((await post({ action: "outra" })).code, 400);
  assert.equal(await total(), 0);
  for (const host of ["updates.push.services.mozilla.com", "web.push.apple.com", "wns2-x.notify.windows.com"]) assert.equal((await post({ action: "ligar", subscription: aparelho(host, host) })).code, 200);
  for (let i = 0; i < 22; i += 1) await saveSubscription(sql, aparelho(i));
  assert.equal(await total(), 20);
  const restantes = (await db.query("SELECT endpoint FROM delivery_push_subs")).rows.map((r) => r.endpoint);
  assert.ok(restantes.includes(aparelho(21).endpoint));
  assert.equal(restantes.includes(aparelho(0).endpoint), false);
});

test("testar manda só para o aparelho pedido e desligar tira da lista", async () => {
  await limpar();
  await post({ action: "ligar", subscription: aparelho(1) });
  await post({ action: "ligar", subscription: aparelho(2) });
  assert.deepEqual((await post({ action: "testar", endpoint: aparelho(2).endpoint })).data, { ok: true, sent: 1 });
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].endpoint, aparelho(2).endpoint);
  assert.equal(enviados[0].payload.tag, "teste");
  assert.equal(enviados[0].options.urgency, "high");
  assert.equal(enviados[0].options.TTL, 300);
  assert.equal(enviados[0].options.vapidDetails.subject, "https://uba-delivery-central.vercel.app");
  assert.equal((await post({ action: "desligar", endpoint: aparelho(2).endpoint })).code, 200);
  assert.deepEqual((await post({ action: "testar", endpoint: aparelho(2).endpoint })).data, { ok: false, sent: 0 });
  assert.equal(await total(), 1);
});

test("aparelho que não existe mais (404/410) sai da lista; outros erros não apagam", async () => {
  await limpar();
  for (const n of [404, 410, 500, 200]) await saveSubscription(sql, aparelho(n));
  falha = (endpoint) => { const code = Number(endpoint.split("/").pop()); return code === 200 ? null : Object.assign(new Error("x"), { statusCode: code }); };
  assert.equal(await sendTo(sql, { title: "a" }), 1);
  assert.equal(await total(), 2);
});

test("repete até aceitar, sem dados do cliente no aviso", async () => {
  await limpar();
  const pedido = await pedir();
  assert.equal(pedido.code, 201, pedido.data.error);
  const id = pedido.data.id; // sem aparelho ligado: o aviso automático não faz nada
  await assentar();
  await saveSubscription(sql, aparelho(1));
  const esperas = [];
  await alertNewOrder(sql, id, { wait: async (ms) => { esperas.push(ms); if (esperas.length === 2) await db.query("UPDATE delivery_orders SET status='confirmado' WHERE id=$1", [id]); } });
  assert.deepEqual(esperas, [25000, 25000]);
  assert.equal(enviados.length, 2);
  const [primeiro, segundo] = enviados.map((e) => e.payload);
  assert.equal(primeiro.title, `🛎️ Pedido novo #${id}`);
  assert.equal(segundo.title, `🛎️ Pedido #${id} esperando você aceitar`);
  assert.deepEqual(Object.keys(primeiro).sort(), ["body", "orderId", "tag", "title", "url"]);
  assert.match(primeiro.body, /^CENTRO · R\$\s\d+,\d\d$/i);
  assert.doesNotMatch(JSON.stringify(enviados.map((e) => e.payload)), /Mariana|999990001|Secreta|77/);
});

test("para no máximo de avisos, no cancelamento, ao apagar o pedido e sem aparelhos", async () => {
  await limpar();
  const id = (await pedir()).data.id;
  await assentar();
  let n = 0;
  const send = async () => { n += 1; };
  const wait = async () => {};
  await alertNewOrder(sql, id, { wait, send }); // sem aparelhos
  assert.equal(n, 0);
  await saveSubscription(sql, aparelho(1));
  await alertNewOrder(sql, id, { wait, send });
  assert.equal(n, 10);
  n = 0;
  await alertNewOrder(sql, id, { send, wait: () => db.query("UPDATE delivery_orders SET status='cancelado' WHERE id=$1", [id]) });
  assert.equal(n, 1);
  await db.query("UPDATE delivery_orders SET status='novo' WHERE id=$1", [id]);
  n = 0;
  await alertNewOrder(sql, id, { send, wait: () => db.query("DELETE FROM delivery_orders WHERE id=$1", [id]) });
  assert.equal(n, 1);
});

test("o pedido novo dispara o aviso sozinho", async () => {
  await limpar();
  await saveSubscription(sql, aparelho(1));
  const res = await pedir();
  assert.equal(res.code, 201);
  await assentar();
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].payload.orderId, res.data.id);
});

test("o pedido é aceito mesmo com o aviso falhando", async () => {
  await limpar();
  await saveSubscription(sql, aparelho(1));
  falha = () => new Error("sem rede");
  assert.equal((await pedir()).code, 201);
  await assentar();
  pushQuebrado = true;
  try {
    assert.equal((await pedir()).code, 201);
    await assentar();
    await alertNewOrder(sql, 1, { wait: async () => {} });
  } finally { pushQuebrado = false; }
});

test("trocar a senha desliga os avisos de todos os aparelhos", async () => {
  await limpar();
  await saveSubscription(sql, aparelho(1));
  await saveSubscription(sql, aparelho(2));
  assert.equal((await call(senha, { method: "POST", token: "teste", body: { atual: "errada", nova: "bolo-2026" } })).code, 400);
  assert.equal(await total(), 2);
  assert.equal((await call(senha, { method: "POST", token: "teste", body: { atual: "teste", nova: "bolo-2026" } })).code, 200);
  assert.equal(await total(), 0);
});

test("vercel.json dá tempo para os avisos repetirem", async () => {
  const { readFile } = await import("node:fs/promises");
  const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(vercel.functions["api/orders.js"].maxDuration, 300);
});
