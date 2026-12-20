import {
  DAY_NAMES, DEFAULT_SETTINGS, brl, buildOrder, feeFor, normalizeSettings, paymentOptions, paymentText, storeStatus, whatsappText,
} from "/shared/store.js?v=5";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const OTHER = "__outro__";
const CART_KEY = "uba-delivery-cart";
const ME_KEY = "uba-delivery-cliente";
const LAST_KEY = "uba-delivery-ultimo";
const PLUS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const MINUS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const STEP_TITLES = { 1: "Sua sacola", 2: "Onde entregar?", 3: "Pagamento" };

let settings = normalizeSettings(DEFAULT_SETTINGS);
let status = storeStatus(settings);
let online = false;
let pixOnline = false;
let cart = load(CART_KEY, {});
let step = 1;
let skippedEntrega = false;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* modo anônimo */ }
}
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}
const byId = (id) => settings.menu.find((m) => m.id === id);

// ---------- início ----------
async function boot() {
  try {
    const r = await fetch("/api/config", { cache: "no-store" });
    const data = await r.json();
    settings = normalizeSettings(data.settings);
    online = Boolean(data.database);
    pixOnline = Boolean(data.pixOnline);
  } catch { online = false; }
  status = storeStatus(settings);
  for (const id of Object.keys(cart)) { const m = byId(id); if (!m || !m.available) delete cart[id]; }
  save(CART_KEY, cart);
  renderStatus(); renderChips(); renderMenu(); fillBairros(); fillMe(); renderAll();
  if (load(LAST_KEY, null)) $("trackLast").classList.remove("hidden");
  if (settings.whatsapp) $("waHelp").href = `https://wa.me/${settings.whatsapp}`;
}

function renderStatus() {
  const el = $("status");
  el.classList.toggle("closed", !status.open);
  let msg;
  if (status.open) msg = status.closesAt ? `Aberto até ${status.closesAt}h` : "Aberto agora";
  else if (status.next) msg = `Fechado · abre ${status.next.label} ${status.next.opens}h`;
  else msg = "Fechado agora";
  el.querySelector("span").textContent = msg;
  $("hours").innerHTML = [2, 3, 4, 5, 6, 0, 1].map((d) => {
    const h = settings.hours[d];
    return `<div class="${d === status.today ? "today" : ""}"><b>${d === status.today ? "Hoje" : DAY_NAMES[d]}</b><span>${h ? `${h[0]}h–${h[1]}h` : "fechado"}</span></div>`;
  }).join("");
  if (settings.notice) { $("notice").textContent = settings.notice; $("notice").classList.remove("hidden"); }
}
$("status").addEventListener("click", () => {
  const h = $("hours"); h.hidden = !h.hidden;
  $("status").setAttribute("aria-expanded", String(!h.hidden));
});

// ---------- cardápio ----------
function groupsWithItems() {
  return settings.groups.filter((g) => settings.menu.some((m) => m.group === g.id));
}
function renderChips() {
  $("chips").innerHTML = `<div class="chips-in">${groupsWithItems().map((g, i) =>
    `<button type="button" class="chip${i === 0 ? " on" : ""}" data-chip="${g.id}">${esc(g.title)}</button>`).join("")}</div>`;
}
function renderMenu() {
  $("menu").innerHTML = groupsWithItems().map((g) => {
    const items = settings.menu.filter((m) => m.group === g.id);
    items.sort((a, b) => Number(b.available) - Number(a.available));
    const [first, ...rest] = g.title.split(" ");
    return `<section class="group" id="g-${g.id}" data-group="${g.id}"><h2>${esc(first)} <em>${esc(rest.join(" "))}</em></h2>
      <div class="grid">${items.map(card).join("")}</div></section>`;
  }).join("");
}
function card(m) {
  const q = cart[m.id] || 0;
  const name = `${m.cobertura} com ${m.recheio}`;
  const control = !m.available ? ""
    : q ? `<div class="step-ctl"><button type="button" data-dec="${m.id}" aria-label="Tirar um ${esc(name)}">${MINUS}</button><b aria-live="polite">${q}</b><button type="button" data-inc="${m.id}" aria-label="Pôr mais um ${esc(name)}">${PLUS}</button></div>`
      : `<button type="button" class="add-btn" data-inc="${m.id}" aria-label="Adicionar ${esc(name)}" title="Adicionar">${PLUS}</button>`;
  return `<article class="item${m.available ? "" : " off"}${q ? " in" : ""}" id="it-${m.id}">
    <div class="ph"><img src="${esc(m.img)}" alt="Alfajor de ${esc(m.cobertura)} com recheio de ${esc(m.recheio)}" loading="lazy" width="300" height="300">
      ${q ? `<span class="qty-badge">${q}</span>` : ""}${m.available ? "" : '<span class="soon">Volta em breve</span>'}</div>
    <div class="b"><div class="c">${esc(m.cobertura)}</div><div class="r">recheio de <em>${esc(m.recheio.toLowerCase())}</em></div>
      ${m.available ? `<div class="row"><span class="price">${brl(m.price)}</span>${control}</div>` : ""}</div></article>`;
}

// realce do chip conforme a rolagem
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    document.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.dataset.chip === e.target.dataset.group));
    document.querySelector(".chip.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}, { rootMargin: "-40% 0px -55% 0px" });
$("moreBtn").addEventListener("click", () => closeSheet());
const observeGroups = () => document.querySelectorAll(".group").forEach((g) => io.observe(g));

// ---------- sacola ----------
const count = () => Object.values(cart).reduce((s, n) => s + n, 0);
const subtotal = () => Object.entries(cart).reduce((s, [id, n]) => s + (byId(id)?.price || 0) * n, 0);
function bairroValue() {
  const v = $("f-bairro").value;
  return v === OTHER ? $("f-bairro-other").value.trim() : v;
}
function currentFee() { const b = bairroValue(); return b ? feeFor(settings, b) : null; }
function cartTotal() { return Math.round((subtotal() + (currentFee() || 0)) * 100) / 100; }

function change(id, delta) {
  const m = byId(id);
  if (!m || !m.available) return;
  const next = Math.max(0, Math.min(200, (cart[id] || 0) + delta));
  if (next) cart[id] = next; else delete cart[id];
  save(CART_KEY, cart);
  const el = $(`it-${id}`);
  if (el) {
    const focusInc = document.activeElement?.dataset?.inc === id;
    el.outerHTML = card(m);
    if (focusInc) $(`it-${id}`).querySelector("[data-inc]")?.focus();
  }
  if (!count() && step > 1) goStep(1);
  renderAll();
}

function renderLines() {
  const entries = Object.entries(cart);
  $("emptyCart").hidden = entries.length > 0;
  $("lines").innerHTML = entries.map(([id, n]) => {
    const m = byId(id);
    return `<div class="line"><img src="${esc(m.img)}" alt=""><div class="n">${esc(m.cobertura)}<small>${esc(m.recheio)} · ${n > 1 ? `${n} × ${brl(m.price)} = <b>${brl(m.price * n)}</b>` : brl(m.price)}</small></div>
      <div class="step-ctl"><button type="button" data-dec="${id}" aria-label="Tirar um">${MINUS}</button><b>${n}</b><button type="button" data-inc="${id}" aria-label="Pôr mais um">${PLUS}</button></div></div>`;
  }).join("");
}

function renderTotals() {
  const n = count();
  $("bar").hidden = n === 0 || !$("panel").hidden;
  $("barCount").textContent = n;
  $("barTotal").textContent = brl(subtotal());
  const fee = currentFee();
  if (step === 1 || !bairroValue()) {
    $("totals").innerHTML = `<div class="t"><span>Alfajores</span><span>${brl(subtotal())}</span></div>${n ? "<div><span>+ taxa de entrega no próximo passo</span></div>" : ""}`;
    return;
  }
  $("totals").innerHTML = `<div><span>Alfajores</span><span>${brl(subtotal())}</span></div>
    <div><span>Entrega</span><span>${fee === null ? "—" : fee ? brl(fee) : "grátis"}</span></div>
    <div class="t"><span>Total</span><span>${brl(cartTotal())}</span></div>`;
}

function renderAll() {
  renderLines(); renderStepper(); renderTotals(); syncPayment();
  if (step === 3) renderAddr();
}

// ---------- etapas ----------
function renderStepper() {
  document.querySelectorAll("#steps i").forEach((d) => {
    const n = Number(d.dataset.s);
    d.classList.toggle("done", n < step); d.classList.toggle("cur", n === step);
  });
  document.querySelectorAll(".step").forEach((el) => { el.hidden = Number(el.dataset.step) !== step; });
  $("stepTitle").textContent = STEP_TITLES[step];
  $("back").setAttribute("aria-label", step === 1 ? "Fechar sacola" : "Voltar");
  const next = $("next");
  const empty = !count();
  const closedLabel = status.next ? `Fechado · abre ${status.next.label} ${status.next.opens}h` : "Loja fechada agora";
  if (empty) next.textContent = "Escolha seus alfajores";
  else if (step === 3) next.textContent = status.open ? `Fazer pedido · ${brl(cartTotal())}` : closedLabel;
  else next.textContent = "Continuar";
  next.disabled = empty || (step === 3 && !status.open);
}

function showErr(msg, field) {
  $("err").textContent = msg || "";
  document.querySelectorAll(".bad").forEach((el) => el.classList.remove("bad"));
  if (field) { const el = $(field); el?.classList.add("bad"); el?.focus(); }
}

function validateStep(s) {
  if (s === 1) return count() ? null : ["Sua sacola está vazia."];
  if (s === 2) {
    const v = (id) => $(id).value.trim();
    if (v("f-name").length < 2) return ["Qual é o seu nome?", "f-name"];
    if (v("f-phone").replace(/\D/g, "").length < 10) return ["Coloque seu WhatsApp com DDD, tipo (88) 9 9999-9999.", "f-phone"];
    if (v("f-street").length < 3) return ["Falta o nome da rua.", "f-street"];
    if (!v("f-number")) return ["Falta o número da casa (ou escreva S/N).", "f-number"];
    if (!$("f-bairro").value) return ["Escolha o seu bairro.", "f-bairro"];
    if (bairroValue().length < 2) return ["Digite o nome do seu bairro.", "f-bairro-other"];
    if (currentFee() === null) return ["Ainda não entregamos nesse bairro. Chame a gente no WhatsApp.", "f-bairro"];
    return null;
  }
  if (s === 3) {
    const method = document.querySelector('input[name="method"]:checked')?.value;
    if (!method) return ["Escolha como vai pagar."];
    const { errors } = buildOrder(settings, readForm(), { pixOnline });
    if (errors.length) return [errors[0], errors[0].includes("troco") && document.querySelector('input[name="needsChange"]:checked')?.value === "sim" ? "f-change" : null];
    return null;
  }
  return null;
}

function goStep(s) {
  step = s; showErr("");
  renderAll();
  $("form").scrollTop = 0;
  if (s === 2) {
    const first = [...document.querySelectorAll('.step[data-step="2"] input')].find((i) => !i.value && !i.classList.contains("hidden"));
    first?.focus({ preventScroll: true });
  }
}

$("next").addEventListener("click", () => {
  if (step === 1) {
    if (!count()) return;
    // Cliente que já pediu antes: pula direto para o pagamento, com o endereço salvo.
    skippedEntrega = !validateStep(2);
    goStep(skippedEntrega ? 3 : 2);
  } else if (step === 2) {
    const bad = validateStep(2);
    if (bad) { showErr(bad[0], bad[1]); return; }
    saveMe(); skippedEntrega = false;
    goStep(3);
  } else {
    const bad = validateStep(3);
    if (bad) { showErr(bad[0], bad[1]); return; }
    submit();
  }
});
$("back").addEventListener("click", () => {
  if (step === 1) closeSheet();
  else goStep(step === 3 && skippedEntrega ? 1 : step - 1);
});

function openSheet() {
  $("panel").hidden = false; document.body.classList.add("lock"); $("bar").hidden = true;
  goStep(1);
  $("next").focus({ preventScroll: true });
}
function closeSheet() { $("panel").hidden = true; document.body.classList.remove("lock"); renderTotals(); }
$("openCart").addEventListener("click", openSheet);
$("panel").addEventListener("click", (e) => { if (e.target === $("panel")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("panel").hidden) closeSheet(); });

document.addEventListener("click", (e) => {
  const inc = e.target.closest("[data-inc]"); const dec = e.target.closest("[data-dec]");
  if (inc) change(inc.dataset.inc, 1);
  if (dec) change(dec.dataset.dec, -1);
  const chip = e.target.closest("[data-chip]");
  if (chip) $(`g-${chip.dataset.chip}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const edit = e.target.closest("[data-edit]");
  if (edit) { skippedEntrega = false; goStep(Number(edit.dataset.edit)); }
});

// ---------- entrega ----------
function fillBairros() {
  const sel = $("f-bairro");
  const opts = settings.fees.map((f) => `<option value="${esc(f.bairro)}">${esc(f.bairro)} · ${f.fee ? brl(f.fee) : "entrega grátis"}</option>`);
  if (!settings.fees.length || settings.allowOtherBairro) opts.push(`<option value="${OTHER}">${settings.fees.length ? "Outro bairro" : "Digitar meu bairro"}</option>`);
  sel.innerHTML = `<option value="">Escolha seu bairro…</option>${opts.join("")}`;
  if (!settings.fees.length) { sel.value = OTHER; sel.classList.add("hidden"); }
  syncBairro();
}
function syncBairro() { $("f-bairro-other").classList.toggle("hidden", $("f-bairro").value !== OTHER); }
$("f-bairro").addEventListener("change", () => { syncBairro(); if ($("f-bairro").value === OTHER) $("f-bairro-other").focus(); renderAll(); });
$("f-bairro-other").addEventListener("input", renderAll);

function fillMe() {
  const me = load(ME_KEY, {});
  for (const k of ["name", "phone", "street", "number"]) if (me[k]) $(`f-${k}`).value = me[k];
  const extra = [me.complement, me.reference].filter(Boolean).join(" · ");
  if (extra) $("f-complement").value = extra;
  if (me.bairro) {
    const known = settings.fees.some((f) => f.bairro === me.bairro);
    if (known) $("f-bairro").value = me.bairro;
    else if (!settings.fees.length || settings.allowOtherBairro) { $("f-bairro").value = OTHER; $("f-bairro-other").value = me.bairro; }
    syncBairro();
  }
  const pay = me.pay || {};
  const pick = (name, value) => { const el = document.querySelector(`input[name="${name}"][value="${value}"]`); if (el) el.checked = true; };
  if (pay.method) pick("method", pay.method);
  if (pay.changeVia) pick("changeVia", pay.changeVia);
  if (pay.changeKey) $("f-changeKey").value = pay.changeKey;
}
function saveMe(withPay = false) {
  const prev = load(ME_KEY, {});
  const f = new FormData($("form"));
  save(ME_KEY, {
    name: $("f-name").value.trim(), phone: $("f-phone").value.trim(), street: $("f-street").value.trim(), number: $("f-number").value.trim(),
    bairro: bairroValue(), complement: $("f-complement").value.trim(), reference: "",
    pay: withPay ? { method: f.get("method"), changeVia: f.get("changeVia"), changeKey: f.get("changeKey") || "" } : prev.pay,
  });
}

// ---------- pagamento ----------
$("form").addEventListener("change", (e) => {
  if (["method", "needsChange", "changeVia"].includes(e.target.name)) { showErr(""); syncPayment(); }
});
$("f-change").addEventListener("input", syncPayment);
$("form").addEventListener("input", (e) => { if (e.target.classList.contains("bad")) showErr(""); });
$("form").addEventListener("submit", (e) => { e.preventDefault(); $("next").click(); });

function syncPayment() {
  const total = cartTotal();
  const opts = paymentOptions(settings, total, pixOnline);
  $("optPixOnline").hidden = !opts.online;
  document.querySelectorAll(".pay .offline").forEach((l) => { l.hidden = opts.onlyOnline; });
  const checked = document.querySelector('input[name="method"]:checked');
  if (checked && checked.closest("label").hidden) checked.checked = false;
  let hint = "";
  if (pixOnline && opts.onlyOnline) hint = `Pedidos a partir de ${brl(settings.onlineOnlyFrom)}: só Pix pelo site.`;
  else if (pixOnline && !opts.online) hint = `Pix pelo site a partir de ${brl(settings.pixOnlineMin)}.`;
  $("payHint").textContent = hint;
  $("payHint").hidden = !hint;

  const method = document.querySelector('input[name="method"]:checked')?.value;
  const needs = document.querySelector('input[name="needsChange"]:checked')?.value === "sim";
  const via = document.querySelector('input[name="changeVia"]:checked')?.value;
  $("changeBox").hidden = method !== "dinheiro";
  $("changeMore").hidden = !needs;
  $("changeKeyBox").hidden = via !== "pix";
  const info = $("changeInfo");
  const forValue = Number(String($("f-change").value || "").replace(/\./g, "").replace(",", "."));
  info.classList.remove("bad");
  if (!forValue) info.textContent = "";
  else if (forValue <= total) { info.textContent = `Precisa ser mais que o total (${brl(total)}).`; info.classList.add("bad"); }
  else info.textContent = `Troco: ${brl(forValue - total)} ${via === "pix" ? "no seu Pix" : "em dinheiro"}`;
}

function readForm() {
  const f = new FormData($("form"));
  return {
    customer: {
      name: f.get("name"), phone: f.get("phone"), street: f.get("street"), number: f.get("number"),
      bairro: bairroValue(), complement: f.get("complement"), reference: "",
    },
    items: Object.entries(cart).map(([id, qty]) => ({ id, qty })),
    payment: {
      method: f.get("method"),
      needsChange: f.get("needsChange") === "sim" ? true : f.get("needsChange") === "nao" ? false : undefined,
      changeFor: String(f.get("changeFor") || "").replace(/\./g, "").replace(",", "."),
      changeVia: f.get("changeVia"),
      changeKey: f.get("changeKey"),
    },
    notes: f.get("notes"),
  };
}

// ---------- endereço resumido ----------
function renderAddr() {
  const c = readForm().customer;
  $("addrText").innerHTML = `<b>${esc(c.name)}</b>${esc(c.street)}, ${esc(c.number)} · ${esc(c.bairro)}${c.complement ? `<br>${esc(c.complement)}` : ""}`;
}
$("noteToggle").addEventListener("click", () => {
  $("noteBox").hidden = false; $("noteToggle").hidden = true; $("f-notes").focus();
});

async function submit() {
  const input = readForm();
  const check = buildOrder(settings, input, { pixOnline });
  if (check.errors.length) { showErr(check.errors[0]); return; }
  saveMe(true);
  const btn = $("next");
  btn.disabled = true; btn.textContent = "Enviando seu pedido…";
  try {
    if (!online) throw Object.assign(new Error("offline"), { offline: true });
    const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    const data = await r.json().catch(() => ({}));
    if (r.status === 503) throw Object.assign(new Error("offline"), { offline: true });
    if (!r.ok) throw new Error(data.error || "Não deu pra enviar agora. Tente de novo.");
    const last = { id: data.id, token: data.token, order: data.order, at: data.createdAt, pix: data.pix };
    save(LAST_KEY, last);
    cart = {}; save(CART_KEY, cart);
    $("f-notes").value = ""; $("noteBox").hidden = true; $("noteToggle").hidden = false;
    step = 1;
    showDone(last);
  } catch (error) {
    if (error.offline && settings.whatsapp) {
      // Sem banco: o pedido vai direto pelo WhatsApp da UBA.
      window.open(`https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(whatsappText(check.order))}`, "_blank");
      toast("Abrimos o WhatsApp com o seu pedido. É só enviar!");
    } else showErr(error.offline ? "Não deu pra enviar agora. Chame a gente no WhatsApp." : error.message);
  } finally {
    renderAll();
  }
}

// ---------- pedido feito ----------
const STEPS = [
  ["novo", "Pedido enviado"], ["confirmado", "Confirmado pela UBA"], ["preparando", "Separando seus alfajores"],
  ["saiu", "Saiu para entrega"], ["entregue", "Entregue"],
];
let poll = null;

function showDone(last) {
  closeSheet();
  $("shop").hidden = true; $("bar").hidden = true; $("done").hidden = false;
  window.scrollTo(0, 0);
  $("doneTitle").textContent = `Pedido #${last.id} recebido!`;
  const o = last.order;
  $("doneTotals").innerHTML = o.items.map((i) => `<div><span>${i.qty}× ${esc(i.name)}</span><span>${brl(i.total)}</span></div>`).join("")
    + `<div><span>Entrega</span><span>${o.fee ? brl(o.fee) : "grátis"}</span></div>`
    + `<div class="t"><span>Total</span><span>${brl(o.total)}</span></div>`
    + `<div class="pm"><span class="muted">${esc(paymentText(o.payment))}</span></div>`;
  $("doneWa").hidden = !settings.whatsapp;
  if (settings.whatsapp) $("doneWa").href = `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(whatsappText(o, last.id))}`;
  renderTimeline("novo");
  renderPix(last.pix);
  clearInterval(poll);
  const tick = async () => {
    try {
      const r = await fetch(`/api/track?id=${last.id}&t=${encodeURIComponent(last.token)}`, { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      renderTimeline(d.status);
      renderPix(d.status === "cancelado" ? null : d.pix);
      if (["entregue", "cancelado"].includes(d.status)) clearInterval(poll);
    } catch { /* tenta de novo */ }
  };
  tick(); poll = setInterval(tick, last.pix && last.pix.status !== "pago" ? 5000 : 15000);
}

let pixCode = "";
function renderPix(pix) {
  const box = $("pixBox");
  if (!pix || !pix.payload) { box.hidden = true; return; }
  box.hidden = false;
  pixCode = pix.payload;
  const paid = pix.status === "pago";
  box.classList.toggle("paid", paid);
  $("pixTitle").textContent = paid ? "Pix recebido ✓" : `Pague ${brl(pix.value)} com Pix`;
  $("pixSub").textContent = paid ? "Obrigada! Seu pagamento já caiu." : "Leia o QR Code no app do seu banco ou copie o código.";
  $("pixImg").hidden = paid || !pix.image;
  $("pixCopy").hidden = paid;
  if (pix.image && !paid) $("pixImg").src = `data:image/png;base64,${pix.image}`;
}
$("pixCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(pixCode); toast("Código Pix copiado!"); }
  catch { toast("Não deu pra copiar. Use o QR Code."); }
});

function renderTimeline(current) {
  if (current === "cancelado") {
    $("doneSub").textContent = "Este pedido foi cancelado. Se tiver dúvida, chame a gente no WhatsApp.";
    $("timeline").innerHTML = ""; return;
  }
  const at = STEPS.findIndex(([s]) => s === current);
  $("timeline").innerHTML = STEPS.map(([, label], i) => `<li class="${i <= at ? "on" : ""}${i === at ? " now" : ""}"><i></i>${label}</li>`).join("");
  $("doneSub").textContent = current === "entregue" ? "Bom apetite! Obrigada por pedir com a UBA 💜" : "Esta tela atualiza sozinha.";
}

$("again").addEventListener("click", () => {
  clearInterval(poll);
  $("done").hidden = true; $("shop").hidden = false;
  $("trackLast").classList.remove("hidden");
  renderMenu(); observeGroups(); step = 1; renderAll();
});
$("trackLast").addEventListener("click", () => { const last = load(LAST_KEY, null); if (last) showDone(last); });

boot().then(observeGroups);

// App instalável: guarda o visual para abrir rápido (nunca guarda /api).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
