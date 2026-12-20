// Regras do UBA Delivery que valem igual no navegador e no servidor.
// O servidor sempre recalcula preços e taxa: o que o navegador manda é só a escolha do cliente.

export const TIME_ZONE = "America/Fortaleza";
export const DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const STATUSES = ["novo", "confirmado", "preparando", "saiu", "entregue", "cancelado"];
export const PAYMENTS = ["pix_online", "pix", "dinheiro", "cartao"];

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
  defaultFee: 5,
  allowOtherBairro: true,
  fees: [],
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
const hour = (value) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= 24 ? n : null;
};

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
  const menu = (Array.isArray(s.menu) ? s.menu : d.menu)
    .map((m) => ({
      id: text(m?.id, 60).replace(/[^a-z0-9_-]/gi, ""),
      group: text(m?.group, 40),
      cobertura: text(m?.cobertura, 60),
      recheio: text(m?.recheio, 60),
      price: money(m?.price, 0),
      img: /^\/assets\/img\/[a-z0-9_.-]+$/i.test(String(m?.img || "")) ? String(m.img) : "/assets/img/logo.png",
      available: m?.available !== false,
    }))
    .filter((m) => m.id && !seen.has(m.id) && seen.add(m.id) && groupIds.has(m.group) && m.price > 0)
    .slice(0, 100);
  const fees = (Array.isArray(s.fees) ? s.fees : d.fees)
    .map((f) => ({ bairro: text(f?.bairro, 60), fee: money(f?.fee, 0) }))
    .filter((f) => f.bairro)
    .slice(0, 80);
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
    pixKey: text(s.pixKey ?? d.pixKey, 120),
    pixName: text(s.pixName ?? d.pixName, 60),
    mode: ["auto", "aberto", "fechado"].includes(s.mode) ? s.mode : d.mode,
    notice: text(s.notice ?? d.notice, 200),
    minOrder: money(s.minOrder ?? d.minOrder, 0),
    pixOnlineMin: money(s.pixOnlineMin ?? d.pixOnlineMin, d.pixOnlineMin),
    onlineOnlyFrom: money(s.onlineOnlyFrom ?? d.onlineOnlyFrom, 0),
    defaultFee: money(s.defaultFee ?? d.defaultFee, d.defaultFee),
    allowOtherBairro: s.allowOtherBairro === undefined ? d.allowOtherBairro : Boolean(s.allowOtherBairro),
    fees,
    drivers,
    hours,
    groups,
    menu,
  };
}

// Configuração que pode ir para o navegador de qualquer um: entregadores sem PIN.
export function publicSettings(settings) {
  return { ...settings, drivers: (settings.drivers || []).map(({ id, name }) => ({ id, name })) };
}

// O que o entregador precisa cobrar na porta, em palavras simples.
export function collectInfo(order) {
  const p = order?.payment || {};
  const total = Number(order?.total || 0);
  const pixPaid = order?.pix?.status === "pago";
  if (p.method === "pix_online" || pixPaid) {
    return pixPaid
      ? { kind: "pago", amount: 0, text: "JÁ PAGO no Pix ✓" }
      : { kind: "pix_pendente", amount: total, text: `Pix pelo site ainda não caiu · cobrar ${brl(total)}` };
  }
  if (p.method === "pix") return { kind: "pix", amount: total, text: `Cobrar ${brl(total)} no Pix` };
  if (p.method === "cartao") return { kind: "cartao", amount: total, text: `Cobrar ${brl(total)} no cartão` };
  if (p.method === "dinheiro") {
    if (!p.changeFor) return { kind: "dinheiro", amount: total, text: `Cobrar ${brl(total)} em dinheiro · sem troco` };
    if (p.changeVia === "pix") {
      return { kind: "dinheiro", amount: total, text: `Cobrar ${brl(total)} em dinheiro · troco ${brl(p.change)} no Pix para ${p.changeKey}` };
    }
    return { kind: "dinheiro", amount: total, text: `Cobrar ${brl(total)} em dinheiro · levar troco de ${brl(p.change)}` };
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

export function feeFor(settings, bairro) {
  const wanted = text(bairro, 60).toLowerCase();
  const match = settings.fees.find((f) => f.bairro.toLowerCase() === wanted);
  if (match) return match.fee;
  if (settings.fees.length && !settings.allowOtherBairro) return null;
  return settings.defaultFee;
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

export function buildOrder(settings, input, { pixOnline = false } = {}) {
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
    if (!m.available) { errors.push(`${m.cobertura} + ${m.recheio} está esgotado agora.`); continue; }
    qty.set(m.id, Math.min(200, (qty.get(m.id) || 0) + n));
  }
  const items = [...qty].map(([id, n]) => {
    const m = byId.get(id);
    return { id, name: `${m.cobertura} + ${m.recheio}`, qty: n, price: m.price, total: money(m.price * n) };
  });
  if (!items.length) errors.push("Seu carrinho está vazio.");
  const count = items.reduce((s, i) => s + i.qty, 0);
  if (count > 300) errors.push("Para pedidos acima de 300 alfajores, chame a gente no WhatsApp.");

  const subtotal = money(items.reduce((s, i) => s + i.total, 0));
  if (settings.minOrder && subtotal < settings.minOrder) {
    errors.push(`O pedido mínimo é R$ ${settings.minOrder.toFixed(2).replace(".", ",")}.`);
  }
  const fee = feeFor(settings, customer.bairro);
  if (fee === null) errors.push("Ainda não entregamos nesse bairro. Chame a gente no WhatsApp.");

  const p = body.payment && typeof body.payment === "object" ? body.payment : {};
  const total = money(subtotal + (fee || 0));
  const opts = paymentOptions(settings, total, pixOnline);
  let method = PAYMENTS.includes(p.method) ? p.method : null;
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
  const changeVia = needsChange && p.changeVia === "pix" ? "pix" : "dinheiro";
  const changeKey = changeVia === "pix" && needsChange ? (text(p.changeKey, 80) || customer.phone) : "";
  if (method === "dinheiro" && p.needsChange === undefined) errors.push("Diga se vai precisar de troco.");
  if (needsChange && !changeFor) errors.push("Diga para quanto é o troco.");
  if (needsChange && changeFor && changeFor <= total) errors.push("O troco precisa ser para um valor maior que o total.");

  return {
    errors,
    order: {
      customer,
      items,
      subtotal,
      fee: fee || 0,
      total,
      payment: { method, changeFor, change: changeFor ? money(changeFor - total) : 0, changeVia: needsChange ? changeVia : null, changeKey },
      notes: text(body.notes, 300),
    },
  };
}

export const brl = (n) => `R$ ${Number(n || 0).toFixed(2).replace(".", ",")}`;
export const PAY_LABEL = { pix_online: "Pix pelo site", pix: "Pix na entrega", dinheiro: "Dinheiro", cartao: "Cartão na maquininha" };

export function paymentText(payment) {
  const base = PAY_LABEL[payment?.method] || "-";
  if (payment?.method !== "dinheiro") return base;
  if (!payment.changeFor) return `${base} (sem troco)`;
  return `${base} · troco p/ ${brl(payment.changeFor)} = ${brl(payment.change)} ${payment.changeVia === "pix" ? `no Pix (${payment.changeKey})` : "em dinheiro"}`;
}

export function whatsappText(order, number) {
  const c = order.customer;
  const lines = [
    `*Pedido UBA Delivery${number ? ` #${number}` : ""}*`,
    "",
    ...order.items.map((i) => `${i.qty}x ${i.name} — ${brl(i.total)}`),
    "",
    `Subtotal: ${brl(order.subtotal)}`,
    `Entrega: ${brl(order.fee)}`,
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
