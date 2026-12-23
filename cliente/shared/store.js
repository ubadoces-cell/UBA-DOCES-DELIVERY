// Regras do UBA Delivery que valem igual no navegador e no servidor.
// O servidor sempre recalcula preços e taxa: o que o navegador manda é só a escolha do cliente.

export const TIME_ZONE = "America/Fortaleza";
export const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const STATUSES = ["novo", "confirmado", "preparando", "saiu", "entregue", "cancelado"];
export const PAYMENTS = ["pix_online", "pix", "dinheiro", "cartao"];
// Promoção "frete grátis no 1º pedido": o cliente aceita no app (promo = PROMO_FIRST) e o servidor confere.
export const PROMO_FIRST = "primeiro-frete";
export const PROMO_FIRST_LABEL = "1º pedido: frete grátis";
// Troco que o cliente deixa como crédito no app (vira desconto na próxima compra).
export const CREDIT_MAX_CHANGE = 50;
// Chave para reconhecer o mesmo WhatsApp: DDD + últimos 8 dígitos (ignora o 55 e o 9 extra).
export function phoneKey(value) {
  let d = String(value || "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : "";
}

// Bairros de Limoeiro do Norte - CE: [nome, pedido mínimo, taxa]. Todos começam ativos.
export const FEES_CITY = "LIMOEIRO DO NORTE - CE";
const BAIRROS = [
  ["ANTÔNIO HOLANDA", 0, 1.99], ["AREA RURAL", 0, 0.99], ["ARRAIAL", 19.99, 4.99], ["ARRAIAL DA LAMBADA", 0, 0], ["ARRAIAL DE BAIXO", 19.99, 4.99],
  ["BOA FÉ", 0, 2.99], ["BOM FIM", 0, 1.99], ["BOM JESUS", 0, 1.5], ["BOM JESUS DO CRUZEIRO", 0, 2.99], ["BOM NOME", 0, 3.5],
  ["BROTALÂNDIA", 0, 1.99], ["BROTOLÂNDIA", 0, 1.99], ["CANAFISTULA", 19.99, 4.99], ["CENTRO", 0, 0.99], ["CHAPADA DO APODI", 0, 0],
  ["CIDADE ALTA", 13, 2.99], ["CJ FLORES", 25, 9.99], ["CJ HABITAR BRASIL", 0, 0.99], ["CÓRREGO DE AREIA", 0, 5.99], ["DR JOSÉ SIMÕES", 0, 1.99],
  ["FLORES (RUSSAS)", 0, 15.99], ["HOSPITAL REGIONAL", 19.99, 6.99], ["ILHA DE SANTA TEREZINHA", 0, 2.99], ["JENIPAPEIRO", 0, 1.99],
  ["JOÃO XXIII", 0, 1.99], ["JUREMA", 0, 8.99], ["LAGOA DAS CARNAÚBAS", 0, 9.99], ["LIMOEIRINHO", 0, 1.99], ["LIMOEIRO ALTO", 0, 0],
  ["LOTEAMENTO CONVIVER", 0, 0.5], ["LUÍS ALVES DE FREITAS", 0, 2.5], ["LUIZ ALVES", 0, 2.5], ["MILAGRES", 0, 0.5], ["MONSENHOR OTÁVIO", 0, 1.99],
  ["MORROS", 0, 2.99], ["PEDRA BRANCA", 0, 4.99], ["PERIFERIA", 0, 0], ["PITOMBEIRA", 0, 1.99], ["POPULARES", 0, 1.99], ["QUIXABA", 0, 0.99],
  ["SANTA LUZIA", 0, 2.5], ["SANTA MARIA", 0, 2.5], ["SÃO RAIMUNDO", 19.99, 7.5], ["SÍTIO DANÇAS", 19.99, 7.99], ["SÍTIO ESPINHO", 19.99, 8.99],
  ["SÍTIO GANGORRA", 19.99, 8.99], ["SÍTIO ILHAS", 0, 2.99], ["SÍTIO MARIA DIAS", 0, 0.99], ["SÍTIO MILAGRES", 0, 0.5], ["SOBRADO", 0, 2.99],
  ["SOCORRO", 0, 1.99], ["STO ANTÔNIO", 0, 8.99], ["TABULEIRO ALTO", 0, 0], ["TOMÉ", 0, 20], ["TRIÂNGULO", 12.99, 5.99],
  ["VÁRZEA DO COBRA", 12.99, 7.99], ["VILA TETEU", 12.99, 4.99],
];

const item = (id, group, cobertura, recheio, price, available = true) => ({
  id, group, cobertura, recheio, price, img: `/assets/img/${id}.jpg`, available,
});

export const DEFAULT_SETTINGS = {
  whatsapp: "",
  pixKey: "",
  pixName: "UBA Doces",
  mode: "auto",
  notice: "",
  minOrder: 0,
  // Pix online (Asaas) só a partir deste total; abaixo, pagamento na entrega.
  pixOnlineMin: 20,
  // A partir deste total só aceita Pix online (0 = desligado).
  onlineOnlyFrom: 0,
  // Taxa para bairro fora da lista (só quando allowOtherBairro).
  defaultFee: 5,
  allowOtherBairro: true,
  // Taxa por bairro: { bairro, fee, min (pedido mínimo do bairro), active }.
  fees: BAIRROS.map(([bairro, min, fee]) => ({ bairro, fee, min, active: true })),
  // Frete grátis em todos os bairros (vale por cima das taxas).
  freeDelivery: false,
  // Desconto na taxa de entrega, em % (0 = sem desconto).
  feeDiscount: 0,
  // Frete grátis no 1º pedido de cada cliente (o mesmo WhatsApp só ganha uma vez).
  firstOrderFree: true,
  // Comparativo das taxas (só a Central vê): ponto da loja, consumo da moto, gasolina e km até cada bairro.
  frete: { store: null, kmPerLiter: 49, gas: 6.8, km: {} },
  // Quando a loja zerou os dados (ms): os celulares esquecem os pedidos feitos antes disso.
  resetAt: 0,
  // Entregadores próprios: { id, name, pin }. O PIN nunca sai na configuração pública.
  drivers: [],
  // getDay(): 0 = domingo. [abre, fecha] em horas cheias; null = sem delivery.
  hours: { 0: null, 1: null, 2: [18, 22], 3: [16, 22], 4: [18, 22], 5: [18, 22], 6: [15, 22] },
  groups: [
    { id: "recheados", title: "Nutella & Ninho", sub: "os recheados que chegaram pra ficar" },
    { id: "classicos", title: "Clássicos", sub: "os queridinhos da UBA" },
    { id: "especiais", title: "Especiais", sub: "pra variar o seu momento UBA" },
  ],
  menu: [
    item("pistache_nutella", "recheados", "Pistache", "Nutella", 9),
    item("morango_nutella", "recheados", "Morango", "Nutella", 9),
    item("chocolate_ninho", "recheados", "Chocolate 50% Cacau", "Ninho", 9),
    item("branco_nutella", "recheados", "Chocolate Branco", "Nutella", 9, false),
    item("chocolate_doce", "classicos", "Chocolate 50% Cacau", "Doce de leite", 7),
    item("branco_doce", "classicos", "Chocolate Branco", "Doce de leite", 7.5),
    item("caramelo_doce", "classicos", "Caramelo", "Doce de leite", 7.5, false),
    item("branco_beijinho", "especiais", "Chocolate Branco", "Beijinho", 8),
    item("branco_chocolate", "especiais", "Chocolate Branco", "Chocolate ao leite", 7.5),
    item("chocolate_beijinho", "especiais", "Chocolate 50% Cacau", "Beijinho", 8),
    item("pistache_doce", "especiais", "Pistache", "Doce de leite", 8.5),
    item("morango_doce", "especiais", "Morango", "Doce de leite", 7.5),
    item("chocolate_chocolate", "especiais", "Chocolate 50% Cacau", "Chocolate ao leite", 7.5, false),
    item("chocolate_branco", "especiais", "Chocolate 50% Cacau", "Chocolate branco", 7.5, false),
  ],
};

const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const money = (value, fallback = 0) => {
  const n = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(n) && n >= 0 && n <= 10000 ? n : fallback;
};
const percent = (value) => {
  const n = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
};
// Nome do bairro para comparar: sem acento, sem diferença de maiúscula e espaço.
export const bairroKey = (value) => text(value, 60).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const hour = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= 24 ? n : null;
};

// Combo: um item do cardápio feito de outros sabores, em combo: [{ id, qty }]. cobertura guarda o nome do combo.
export const COMBO_GROUP = { id: "combos", title: "Combos", sub: "mais alfajores por um preço melhor" };
function comboParts(list) {
  const parts = new Map();
  for (const p of list.slice(0, 40)) {
    const id = text(p?.id, 60); const qty = Math.trunc(Number(p?.qty));
    if (id && qty > 0) parts.set(id, Math.min(50, (parts.get(id) || 0) + qty));
  }
  return [...parts].map(([id, qty]) => ({ id, qty }));
}
// O preço real do combo é sempre a soma dos sabores, e ele só fica à venda quando todos os sabores têm.
// "super" (super promocional): 1 por cliente e só na primeira compra dele.
// "on" guarda o que a Central escolheu: quando o sabor volta, o combo volta sozinho.
function withCombos(menu) {
  const flavors = new Map(menu.filter((m) => !m.combo).map((m) => [m.id, m]));
  return menu.map(({ offer, ...m }) => {
    if (!m.combo) return m;
    const parts = m.combo.map((p) => ({ ...p, m: flavors.get(p.id) }));
    const price = money(parts.reduce((sum, p) => sum + (p.m?.price || 0) * p.qty, 0));
    return {
      ...m, price, promo: offer < price ? offer : 0, available: m.on && price > 0 && parts.every((p) => p.m?.available),
      recheio: parts.filter((p) => p.m).map((p) => `${p.qty}× ${p.m.cobertura} + ${p.m.recheio}`).join(", "),
    };
  });
}
// Nome do item no pedido. No combo vai junto o que tem dentro, para quem separa e para quem entrega.
export const itemTitle = (m) => (m.combo ? `${m.cobertura} (${m.recheio})` : `${m.cobertura} + ${m.recheio}`);
const unitsOf = (m) => (m.combo ? m.combo.reduce((sum, p) => sum + p.qty, 0) : 1);

export function normalizeSettings(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_SETTINGS;
  const hours = {};
  for (let day = 0; day < 7; day += 1) {
    const value = s.hours && day in s.hours ? s.hours[day] : d.hours[day];
    const open = Array.isArray(value) ? hour(value[0]) : null;
    const close = Array.isArray(value) ? hour(value[1]) : null;
    hours[day] = open !== null && close !== null && close > open ? [open, close] : null;
  }
  const groups = (Array.isArray(s.groups) ? s.groups : d.groups)
    .map((g) => ({ id: text(g?.id, 40), title: text(g?.title, 60), sub: text(g?.sub, 120) }))
    .filter((g) => g.id && g.title)
    .slice(0, 20);
  const groupIds = new Set(groups.map((g) => g.id));
  const seen = new Set();
  const menu = withCombos((Array.isArray(s.menu) ? s.menu : d.menu)
    .map((m) => ({
      id: text(m?.id, 60).replace(/[^a-z0-9_-]/gi, ""),
      group: text(m?.group, 40),
      cobertura: text(m?.cobertura, 60),
      recheio: text(m?.recheio, 60),
      price: money(m?.price, 0),
      // Preço com desconto (0 = sem desconto). Só vale quando é menor que o preço normal.
      promo: money(m?.promo, 0) < money(m?.price, 0) ? money(m?.promo, 0) : 0,
      img: /^(\/assets\/img\/[a-z0-9_.-]+|\/api\/foto\?id=[a-z0-9_-]{8,40})$/i.test(String(m?.img || "")) ? String(m.img) : "/assets/img/logo.png",
      available: m?.available !== false,
      ...(Array.isArray(m?.combo) ? { combo: comboParts(m.combo), on: (m.on ?? m.available) !== false, offer: money(m?.promo, 0), auto: m.auto === true, super: m.super === true }
        : { super: m?.super === true && money(m?.promo, 0) > 0 && money(m?.promo, 0) < money(m?.price, 0) }),
    }))
    .filter((m) => m.id && !seen.has(m.id) && seen.add(m.id) && groupIds.has(m.group) && (m.price > 0 || m.combo?.length))
    .slice(0, 100));
  // Entradas antigas ({ bairro, fee }) viram mínimo 0 e ativo.
  // Regra do CHICABA: bairro sem valor de taxa fica desativado até ganhar um preço.
  const feeKeys = new Set();
  const fees = (Array.isArray(s.fees) ? s.fees : d.fees)
    .map((f) => ({ bairro: text(f?.bairro, 60), fee: money(f?.fee, 0), min: money(f?.min, 0), active: f?.active !== false && money(f?.fee, 0) > 0 }))
    .filter((f) => f.bairro && !feeKeys.has(bairroKey(f.bairro)) && feeKeys.add(bairroKey(f.bairro)))
    .slice(0, 200);
  const driverIds = new Set();
  const driverPins = new Set();
  const drivers = (Array.isArray(s.drivers) ? s.drivers : d.drivers)
    .map((x, i) => {
      const name = text(x?.name, 40);
      const slug = text(x?.id, 40).toLowerCase().replace(/[^a-z0-9-]/g, "")
        || name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
        || `entregador-${i + 1}`;
      return { id: slug.slice(0, 40), name, pin: String(x?.pin ?? "").replace(/\D/g, "") };
    })
    .filter((x) => x.name && /^\d{4,8}$/.test(x.pin))
    .map((x) => {
      let id = x.id; let n = 2;
      while (driverIds.has(id)) id = `${x.id}-${n++}`;
      driverIds.add(id);
      return { ...x, id };
    })
    .filter((x) => !driverPins.has(x.pin) && driverPins.add(x.pin))
    .slice(0, 30);
  return {
    whatsapp: String(s.whatsapp ?? d.whatsapp).replace(/\D/g, "").slice(0, 15),
    pixKey: text(s.pixKey ?? d.pixKey, 500),
    pixName: text(s.pixName ?? d.pixName, 60),
    mode: ["auto", "aberto", "fechado"].includes(s.mode) ? s.mode : d.mode,
    notice: text(s.notice ?? d.notice, 200),
    minOrder: money(s.minOrder ?? d.minOrder, 0),
    pixOnlineMin: money(s.pixOnlineMin ?? d.pixOnlineMin, d.pixOnlineMin),
    onlineOnlyFrom: money(s.onlineOnlyFrom ?? d.onlineOnlyFrom, 0),
    defaultFee: money(s.defaultFee ?? d.defaultFee, d.defaultFee),
    allowOtherBairro: s.allowOtherBairro === undefined ? d.allowOtherBairro : Boolean(s.allowOtherBairro),
    fees,
    freeDelivery: s.freeDelivery === undefined ? d.freeDelivery : Boolean(s.freeDelivery),
    feeDiscount: percent(s.feeDiscount ?? d.feeDiscount),
    firstOrderFree: s.firstOrderFree === undefined ? d.firstOrderFree : Boolean(s.firstOrderFree),
    resetAt: Number(s.resetAt) > 0 ? Math.trunc(Number(s.resetAt)) : 0,
    frete: cleanFrete(s.frete ?? d.frete),
    drivers,
    hours,
    groups,
    menu,
  };
}

function cleanFrete(f) {
  const n = (v, min, max, fallback) => { const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? Math.round(x * 100) / 100 : fallback; };
  const km = {};
  for (const [bairro, v] of Object.entries(f?.km && typeof f.km === "object" ? f.km : {}).slice(0, 200)) {
    const value = n(v?.km, 0.1, 200, 0);
    if (value && bairroKey(bairro)) km[bairroKey(bairro)] = { km: value, src: v.src === "mapa" ? "mapa" : "mao" };
  }
  return { store: cleanLocation(f?.store), kmPerLiter: n(f?.kmPerLiter, 5, 150, 49), gas: n(f?.gas, 1, 30, 6.8), km };
}

// A taxa paga a gasolina? Conta ida e volta. ruim = não paga; apertada = sobra menos que o próprio gasto; boa = o resto.
export function compareFee(fee, km, frete) {
  const cost = (km * 2 / frete.kmPerLiter) * frete.gas;
  const left = fee - cost;
  return { cost: money(cost), left: Math.round(left * 100) / 100, level: left < 0 ? "ruim" : fee < cost * 2 ? "apertada" : "boa" };
}

// Configuração que pode ir para o navegador de qualquer um: entregadores sem PIN.
// O Pix da loja também não vai: o cliente só recebe quando o entregador chega (api/track.js).
export function publicSettings(settings) {
  return { ...settings, frete: undefined, pixKey: "", drivers: (settings.drivers || []).map(({ id, name }) => ({ id, name })) };
}

// Etapas do pagamento quando o entregador chega (pay_stage). Texto curto para Central e cliente.
export const PAY_STAGE_TEXT = {
  aguardando: "🛵 Chegou · aguardando pagamento",
  cliente_pagou: "💸 Cliente diz que pagou",
  confirmado: "✅ Pago · confirmado pelo entregador",
  nao_pagou: "⚠️ Cliente não pagou · pedido voltando",
};

// O que o entregador precisa cobrar na porta, em palavras simples.
export function collectInfo(order) {
  const p = order?.payment || {};
  const total = Number(order?.total || 0);
  const pixPaid = order?.pix?.status === "pago";
  if (p.method === "credito") return { kind: "pago", amount: 0, text: "JÁ PAGO com o crédito do cliente ✓" };
  if (p.method === "pix_online" || pixPaid) {
    return pixPaid
      ? { kind: "pago", amount: 0, text: "JÁ PAGO no Pix ✓" }
      : { kind: "pix_pendente", amount: total, text: `Pix pelo site ainda não caiu · cobrar ${brl(total)}` };
  }
  if (p.method === "pix") return { kind: "pix", amount: total, text: `Cobrar ${brl(total)} no Pix` };
  if (p.method === "cartao") return { kind: "cartao", amount: total, text: `Cobrar ${brl(total)} no cartão` };
  if (p.method === "dinheiro") {
    if (!p.changeFor) return { kind: "dinheiro", amount: total, text: `Cobrar ${brl(total)} em dinheiro · sem troco` };
    const base = { kind: "dinheiro", amount: total, change: Number(p.change) || 0, changeVia: p.changeVia || "dinheiro" };
    if (p.changeVia === "pix") {
      return { ...base, text: `Cobrar ${brl(total)} em dinheiro · troco ${brl(p.change)} no Pix para ${p.changeKey}` };
    }
    if (p.changeVia === "credito") {
      return { ...base, text: `Cobrar ${brl(total)} em dinheiro · cliente quer o troco de ${brl(p.change)} como crédito no app` };
    }
    return { ...base, text: `Cobrar ${brl(total)} em dinheiro · levar troco de ${brl(p.change)}` };
  }
  return { kind: "outro", amount: total, text: `Cobrar ${brl(total)}` };
}

// Hora local de Limoeiro do Norte (sem horário de verão).
export function localNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIME_ZONE, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function storeStatus(settings, date = new Date()) {
  const { day, minutes } = localNow(date);
  const today = settings.hours[day];
  let open = Boolean(today && minutes >= today[0] * 60 && minutes < today[1] * 60);
  if (settings.mode === "aberto") open = true;
  if (settings.mode === "fechado") open = false;
  let next = null;
  for (let i = 0; i < 8 && !open; i += 1) {
    const d = (day + i) % 7;
    const h = settings.hours[d];
    if (h && (i > 0 || minutes < h[0] * 60)) {
      next = { day: d, label: i === 0 ? "hoje" : i === 1 ? "amanhã" : DAY_NAMES[d].toLowerCase(), opens: h[0] };
      break;
    }
  }
  return { open, mode: settings.mode, today: day, closesAt: open && today ? today[1] : null, next };
}

// O bairro da lista (ativo ou não) com esse nome, sem ligar para acento e maiúscula.
export function findBairro(settings, bairro) {
  const wanted = bairroKey(bairro);
  if (!wanted) return null;
  return (settings.fees || []).find((f) => bairroKey(f.bairro) === wanted) || null;
}

// Frete grátis e desconto valem por cima de qualquer taxa.
export function applyFeeRules(settings, fee) {
  if (settings.freeDelivery) return 0;
  const pct = Number(settings.feeDiscount) || 0;
  if (pct > 0) return Math.max(0, Math.round(fee * (100 - pct)) / 100);
  return fee;
}

// Taxa que o cliente paga; null = não entregamos nesse bairro (inativo ou fora da lista).
export function feeFor(settings, bairro) {
  const match = findBairro(settings, bairro);
  if (match) return match.active === false ? null : applyFeeRules(settings, match.fee);
  if (settings.fees.length && !settings.allowOtherBairro) return null;
  return applyFeeRules(settings, settings.defaultFee);
}

// Pedido mínimo do bairro (0 = sem mínimo).
export function bairroMin(settings, bairro) {
  const match = findBairro(settings, bairro);
  return match && match.active !== false ? match.min || 0 : 0;
}

export function paymentOptions(settings, total, pixOnline) {
  const online = Boolean(pixOnline) && total >= settings.pixOnlineMin;
  const onlyOnline = online && settings.onlineOnlyFrom > 0 && total >= settings.onlineOnlyFrom;
  return { online, onlyOnline };
}

// Ponto do GPS que o cliente mandou (além do endereço digitado).
export function cleanLocation(loc) {
  if (!loc || typeof loc !== "object") return null;
  const lat = Number(loc.lat), lng = Number(loc.lng), acc = Number(loc.acc);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc: Number.isFinite(acc) && acc > 0 ? Math.round(Math.min(acc, 99999)) : null };
}

// Link do mapa: usa o ponto do GPS quando existe; senão, o endereço escrito.
export function mapsUrl(c) {
  if (c && c.location && Number.isFinite(c.location.lat) && Number.isFinite(c.location.lng)) {
    return `https://www.google.com/maps/search/?api=1&query=${c.location.lat},${c.location.lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.street}, ${c.number}, ${c.bairro}, Limoeiro do Norte - CE`)}`;
}

// firstOrder: o chamador (servidor) já conferiu que esse WhatsApp ainda não fez nenhum pedido.
// credit: saldo de crédito do troco desse WhatsApp (o servidor consulta; o app só mostra). Vale a menos que body.useCredit === false.
// firstBuy: esse WhatsApp nunca comprou, então pode levar o super promocional.
export function buildOrder(settings, input, { pixOnline = false, firstOrder = false, credit = 0, firstBuy = false } = {}) {
  const errors = [];
  const body = input && typeof input === "object" ? input : {};
  const c = body.customer && typeof body.customer === "object" ? body.customer : {};
  const customer = {
    name: text(c.name, 60),
    phone: String(c.phone || "").replace(/\D/g, "").slice(0, 13),
    street: text(c.street, 100),
    number: text(c.number, 15),
    bairro: text(c.bairro, 60),
    complement: text(c.complement, 100),
    reference: text(c.reference, 120),
    location: cleanLocation(c.location),
  };
  if (customer.name.length < 2) errors.push("Informe seu nome.");
  if (customer.phone.length < 10) errors.push("Informe um WhatsApp com DDD.");
  if (customer.street.length < 3) errors.push("Informe a rua.");
  if (!customer.number) errors.push("Informe o número da casa (ou S/N).");
  if (customer.bairro.length < 2) errors.push("Informe o bairro.");
  // Regra do CHICABA: a entrega segue a localização fixa (GPS); o endereço escrito é só para conferir.
  if (!customer.location) errors.push("Marque sua localização para o entregador chegar certinho até você.");

  const byId = new Map(settings.menu.map((m) => [m.id, m]));
  const qty = new Map();
  for (const line of Array.isArray(body.items) ? body.items.slice(0, 60) : []) {
    const m = byId.get(String(line?.id || ""));
    const n = Math.trunc(Number(line?.qty));
    if (!m || !Number.isFinite(n) || n <= 0) continue;
    if (!m.available) { errors.push(`${m.combo ? m.cobertura : itemTitle(m)} está esgotado agora.`); continue; }
    qty.set(m.id, Math.min(200, (qty.get(m.id) || 0) + n));
  }
  const pick = superPick(byId, [...qty].map(([id, n]) => ({ id, qty: n })));
  const items = [...qty].map(([id, n]) => {
    const m = byId.get(id);
    const picked = firstBuy && id === pick; const total = lineTotal(m, n, picked);
    return { id, name: itemTitle(m), qty: n, price: m.super && !m.combo && !(picked && n === 1) ? m.price : priceOf(m), total };
  });
  if (!items.length) errors.push("Seu carrinho está vazio.");
  const supers = items.filter((i) => byId.get(i.id).super && byId.get(i.id).combo);
  if (supers.length && !firstBuy) errors.push(`${byId.get(supers[0].id).cobertura} é só para a primeira compra. Tire da sacola para continuar.`);
  else if (supers.reduce((s, i) => s + i.qty, 0) > 1) errors.push("O super promocional é 1 por cliente. Deixe só 1 na sacola.");
  // O cliente viu o preço da super promoção, mas não tem direito: não cobra mais caro sem ele ver.
  if (body.superOk === true && !firstBuy && items.some((i) => byId.get(i.id).super && !byId.get(i.id).combo)) errors.push("A super promoção é só para a primeira compra. Confira o novo total e envie de novo.");
  const count = items.reduce((s, i) => s + i.qty * unitsOf(byId.get(i.id)), 0);
  if (count > 300) errors.push("Para pedidos acima de 300 alfajores, chame a gente no WhatsApp.");

  const subtotal = money(items.reduce((s, i) => s + i.total, 0));
  if (settings.minOrder && subtotal < settings.minOrder) {
    errors.push(`O pedido mínimo é R$ ${settings.minOrder.toFixed(2).replace(".", ",")}.`);
  }
  const baseFee = feeFor(settings, customer.bairro);
  const promoWanted = String(body.promo || "") === PROMO_FIRST;
  const promoApplies = settings.firstOrderFree && promoWanted && firstOrder && baseFee !== null && baseFee > 0;
  const fee = promoApplies ? 0 : baseFee;
  const listed = findBairro(settings, customer.bairro);
  if (listed) customer.bairro = listed.bairro;
  if (fee === null) {
    errors.push(listed
      ? `No momento não estamos entregando no bairro ${listed.bairro}. Chame a gente no WhatsApp.`
      : "Ainda não entregamos nesse bairro. Chame a gente no WhatsApp.");
  } else {
    const min = bairroMin(settings, customer.bairro);
    if (min && subtotal < min) errors.push(`No bairro ${listed.bairro} o pedido mínimo é ${brl(min)}.`);
  }

  const p = body.payment && typeof body.payment === "object" ? body.payment : {};
  // Os mínimos e as formas de pagamento seguem o valor cheio; o crédito só abate no final.
  const gross = money(subtotal + (fee || 0));
  const creditUsed = body.useCredit === false ? 0 : money(Math.min(Math.max(Number(credit) || 0, 0), gross), 0);
  const total = money(gross - creditUsed);
  const covered = gross > 0 && total === 0; // o crédito paga tudo
  const opts = paymentOptions(settings, gross, pixOnline);
  let method = covered ? "credito" : PAYMENTS.includes(p.method) ? p.method : null;
  if (!method) errors.push("Escolha a forma de pagamento.");
  if (method === "pix_online" && !opts.online) {
    errors.push(pixOnline
      ? `Pix pelo site é para pedidos a partir de ${brl(settings.pixOnlineMin)}. Escolha pagar na entrega.`
      : "Pix pelo site indisponível agora. Escolha pagar na entrega.");
  }
  if (method && method !== "pix_online" && opts.onlyOnline) {
    errors.push(`Pedidos a partir de ${brl(settings.onlineOnlyFrom)} são pagos pelo Pix do site.`);
  }
  const needsChange = method === "dinheiro" && p.needsChange === true;
  const changeFor = needsChange ? money(p.changeFor, 0) : 0;
  const changeVia = needsChange && ["pix", "credito"].includes(p.changeVia) ? p.changeVia : "dinheiro";
  const changeKey = changeVia === "pix" && needsChange ? (text(p.changeKey, 80) || customer.phone) : "";
  if (method === "dinheiro" && p.needsChange === undefined) errors.push("Diga se vai precisar de troco.");
  if (needsChange && !changeFor) errors.push("Diga para quanto é o troco.");
  if (needsChange && changeFor && changeFor <= total) errors.push("O troco precisa ser para um valor maior que o total.");
  if (needsChange && changeVia === "credito" && changeFor > total && money(changeFor - total) > CREDIT_MAX_CHANGE) {
    errors.push(`O troco que fica de crédito pode ser de até ${brl(CREDIT_MAX_CHANGE)}. Peça o troco em dinheiro ou no Pix.`);
  }

  return {
    errors,
    order: {
      customer,
      items,
      subtotal,
      fee: fee || 0,
      creditUsed,
      total,
      payment: { method, changeFor, change: changeFor ? money(changeFor - total) : 0, changeVia: needsChange ? changeVia : null, changeKey },
      notes: text(body.notes, 300),
      promo: promoApplies ? PROMO_FIRST_LABEL : "",
    },
  };
}

// "Pix copia e cola" (código comprido) ou uma chave comum?
export const isPixCode = (key) => /^000201/.test(String(key || ""));
// Quanto o alfajor custa agora: o preço com desconto, quando tem.
// Super promoção: 1 unidade por cliente, só na primeira compra. No combo, sem ela não dá para comprar;
// no alfajor, o sabor continua à venda pelo preço normal. Se houver vários na sacola, vale o de maior desconto.
// items: [{ id, qty }]. Devolve o id que leva a super promoção, ou "".
export function superPick(byId, items) {
  const list = items.map((i) => byId.get(i.id)).filter((m) => m?.super && m.available);
  const combo = list.find((m) => m.combo);
  return (combo || list.sort((a, b) => (b.price - b.promo) - (a.price - a.promo))[0])?.id || "";
}
export const lineTotal = (m, qty, picked) => money(m.super && !m.combo ? m.price * qty - (picked ? m.price - priceOf(m) : 0) : priceOf(m) * qty, 0);
export const priceOf = (m) => (m?.promo > 0 && m.promo < m.price ? m.promo : m?.price || 0);
export const brl = (n) => `R$ ${Number(n || 0).toFixed(2).replace(".", ",")}`;
export const PAY_LABEL = { pix_online: "Pix pelo site", pix: "Pix na entrega", dinheiro: "Dinheiro", cartao: "Cartão na maquininha", credito: "Crédito do app" };

export function paymentText(payment) {
  const base = PAY_LABEL[payment?.method] || "-";
  if (payment?.method !== "dinheiro") return base;
  if (!payment.changeFor) return `${base} (sem troco)`;
  return `${base} · troco p/ ${brl(payment.changeFor)} = ${brl(payment.change)} ${payment.changeVia === "pix" ? `no Pix (${payment.changeKey})` : payment.changeVia === "credito" ? "guardado como crédito no app" : "em dinheiro"}`;
}

export function whatsappText(order, number) {
  const c = order.customer;
  const lines = [
    `*Pedido UBA Delivery${number ? ` #${number}` : ""}*`,
    "",
    ...order.items.map((i) => `${i.qty}x ${i.name} — ${brl(i.total)}`),
    "",
    `Subtotal: ${brl(order.subtotal)}`,
    `Entrega: ${order.promo ? "grátis (1º pedido)" : brl(order.fee)}`,
    order.creditUsed ? `Crédito do troco: -${brl(order.creditUsed)}` : "",
    `*Total: ${brl(order.total)}*`,
    `Pagamento: ${paymentText(order.payment)}`,
    "",
    `Nome: ${c.name}`,
    `Endereço: ${c.street}, ${c.number}${c.complement ? ` (${c.complement})` : ""} — ${c.bairro}`,
    c.reference ? `Referência: ${c.reference}` : "",
    c.location ? `Localização: ${mapsUrl(c)}` : "",
    order.notes ? `Obs.: ${order.notes}` : "",
  ];
  return lines.filter((l, i, a) => l !== "" || (a[i - 1] !== "" && i > 0)).join("\n").trim();
}
