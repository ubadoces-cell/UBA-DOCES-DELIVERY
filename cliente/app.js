import { mountTabbar } from "/tabbar.js?v=1";
import {
  DAY_NAMES, DEFAULT_SETTINGS, bairroMin, brl, buildOrder, cleanLocation, feeFor, findBairro, mapsUrl, normalizeSettings, paymentOptions, itemTitle, paymentText, phoneKey, priceOf, lineTotal, superPick, storeStatus, whatsappText, PROMO_FIRST, CREDIT_MAX_CHANGE, isPixCode,
} from "/shared/store.js?v=20";

// ---------- utilidades ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const OTHER = "__outro__";
const CART_KEY = "uba-delivery-cart";
const NOTES_KEY = "uba-delivery-notas";
const ME_KEY = "uba-delivery-cliente";
const LAST_KEY = "uba-delivery-ultimo";
const HIST_KEY = "uba-delivery-historico";
const PROMO_KEY = "uba-delivery-promo";
const PLUS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v10M2 7h10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const MINUS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7h10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
const STATUS_LABEL = { novo: "Pedido enviado", confirmado: "Confirmado", preparando: "Separando", saiu: "Saiu para entrega", entregue: "Entregue", cancelado: "Cancelado" };
const FINAL = new Set(["entregue", "cancelado"]);
// Etapa do pagamento quando o entregador chega: muda só o texto da linha "Saiu para entrega".
const ARRIVED_TEXT = {
  aguardando: "Entregador chegou · aguardando pagamento", cliente_pagou: "Entregador chegou · conferindo o seu pagamento",
  confirmado: "Pagamento confirmado · já pode receber", nao_pagou: "Pagamento não confirmado · pedido voltando",
};
const stageLabel = (h) => (h.status === "saiu" && h.payStage && ARRIVED_TEXT[h.payStage]) || STATUS_LABEL[h.status || "novo"] || h.status;

const RESET_KEY = "uba-delivery-zerado";
function load(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function save(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* modo anônimo */ } }
function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = msg;
  $("toasts").append(t); setTimeout(() => t.remove(), 2700);
}

// ---------- estado ----------
let settings = normalizeSettings(DEFAULT_SETTINGS);
let status = storeStatus(settings);
let online = false;
let pixOnline = false;
let cart = load(CART_KEY, {});
let notes = load(NOTES_KEY, {});
let step = 1;
let mode = "order"; // "order" = finalizar pedido · "profile" = editar meus dados
let skippedEntrega = false;
let view = "home";
let tabbar = null; // barra de abas de vidro (montada logo antes de goView)
const byId = (id) => settings.menu.find((m) => m.id === id);
const itemName = itemTitle;
const withText = (m) => (m.combo ? m.recheio : `com ${m.recheio.toLowerCase()}`);

// histórico (migra o "último pedido" da versão anterior)
let history = load(HIST_KEY, []);
{
  const last = load(LAST_KEY, null);
  if (last?.id && !history.some((h) => h.id === last.id)) { history.unshift(last); save(HIST_KEY, history.slice(0, 20)); }
}

// ---------- promoção: frete grátis no 1º pedido ----------
// { accepted, refusedAt, elig: { key, ok, at } } guardado neste aparelho. Quem decide de verdade é o servidor.
let promo = load(PROMO_KEY, {});
const savePromo = () => save(PROMO_KEY, promo);
const promoAvailable = () => settings.firstOrderFree && online && history.length === 0;
const formKey = () => phoneKey($("f-phone").value);
// Este WhatsApp ainda pode usar? Enquanto não sabemos, vale que sim (o servidor confere no pedido).
const eligOk = () => { const k = formKey(); return !(k && promo.elig && promo.elig.key === k && promo.elig.ok === false); };
const promoActive = () => promoAvailable() && promo.accepted === true && eligOk();
let eligTimer = null;
async function checkEligibility(force = false) {
  const digits = $("f-phone").value.replace(/\D/g, ""); const key = phoneKey(digits);
  if (!key || !promoAvailable() || !promo.accepted) return null;
  if (!force && promo.elig?.key === key && Date.now() - promo.elig.at < 5 * 60 * 1000) return promo.elig.ok;
  try {
    const r = await fetch(`/api/orders?primeiro=${digits}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    promo.elig = { key, ok: Boolean(d.eligible), at: Date.now() }; savePromo();
    if (d.credit !== undefined) setCredit(digits, d.credit);
    renderPromoChip(); if (!$("flow").hidden) renderFlow();
    return promo.elig.ok;
  } catch { return null; }
}
// ---------- super promocional: 1 por cliente, só na 1ª compra ----------
// Quem decide é o servidor; aqui o combo só deixa de ser oferecido para quem já comprou.
let buyer = { key: "", first: true };
const boughtBefore = () => history.some((h) => h.status !== "cancelado") || (buyer.key !== "" && buyer.key === formKey() && !buyer.first);
const maxQty = (m) => (m.super && m.combo ? 1 : 200);
// Alfajor com super promoção: 1 unidade leva o desconto; as outras, e quem já comprou, pagam o preço normal.
const pickIn = (c) => (boughtBefore() ? "" : superPick(new Map(settings.menu.map((m) => [m.id, m])), Object.entries(c).map(([id, qty]) => ({ id, qty }))));
const lineSum = (id, c = cart) => lineTotal(byId(id), c[id], pickIn(c) === id);
function syncSuper() {
  const block = boughtBefore(); let changed = false; let removed = "";
  for (const m of settings.menu.filter((x) => x.super)) {
    if (!m.combo) { if (Boolean(m.superOff) !== block) { m.superOff = block; changed = true; } continue; }
    const off = block && (m.available || m.superOff);
    if (off === Boolean(m.superOff)) continue;
    m.superOff = off; m.available = !off; changed = true;
    if (off && cart[m.id]) { removed = m.cobertura; delete cart[m.id]; delete notes[m.id]; }
  }
  if (!changed) return;
  save(CART_KEY, cart); save(NOTES_KEY, notes);
  renderFeat(); renderMenu(); observeGroups(); applySearch(); renderBag(); if (!$("flow").hidden) renderFlow();
  if (removed) toast(`${removed} é só da 1ª compra e saiu da sacola.`);
}
const soonText = (m) => (m.combo && m.superOff ? "Só na 1ª compra" : "Aguarde, volta em breve!");
const outTag = (m) => (m.available || (m.combo && m.superOff) ? "" : '<span class="out-tag">Esgotado</span>');
const superTag = (m) => (m.super && m.available && !(m.superOff && !m.combo) ? '<span class="super-tag">🔥 Super promo · 1 por cliente, na 1ª compra</span>' : "");
// ---------- crédito do troco ----------
// Saldo deste WhatsApp (o servidor é quem manda; aqui só mostramos e descontamos na conta).
let credit = { key: "", value: 0 };
let useCredit = true;
let creditTimer = null;
const creditAvail = () => { const k = formKey(); return online && k && credit.key === k ? credit.value : 0; };
const creditNow = () => (useCredit ? Math.min(creditAvail(), grossTotal()) : 0);
function setCredit(digits, value) {
  const key = phoneKey(digits); if (!key) return;
  credit = { key, value: Math.max(0, Math.round(Number(value) * 100) / 100 || 0) };
  renderCredit(); if (!$("flow").hidden) renderFlow();
}
async function refreshCredit() {
  const digits = $("f-phone").value.replace(/\D/g, "");
  if (!online || !phoneKey(digits)) { credit = { key: "", value: 0 }; renderCredit(); return; }
  try {
    const r = await fetch(`/api/orders?primeiro=${digits}`, { cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    buyer = { key: phoneKey(digits), first: d.first !== false }; syncSuper();
    setCredit(digits, d.credit);
  } catch { /* sem sinal: segue sem mostrar crédito */ }
}
function renderCredit() {
  const v = creditAvail();
  $("creditPill").hidden = v <= 0; $("creditPillText").textContent = `💰 Crédito de ${brl(v)}`;
  $("profCredit").hidden = v <= 0; $("profCreditText").textContent = `Você tem ${brl(v)} de crédito 💰`;
}
$("useCredit").addEventListener("change", () => { useCredit = $("useCredit").checked; showErr(""); renderFlow(); });

// O aviso do 1º pedido fica no próprio chip da entrega ("Entrega grátis no 1º pedido").
function renderPromoChip() { $("promoPill").hidden = true; updateFeeFact(); }
function updateFeeFact() {
  const fees = activeBairros().map((f) => feeFor(settings, f.bairro));
  if (settings.allowOtherBairro || !settings.fees.length) fees.push(feeFor(settings, "") ?? settings.defaultFee);
  const min = Math.min(...fees); const max = Math.max(...fees);
  const paid = fees.filter((f) => f > 0); const minPaid = paid.length ? Math.min(...paid) : 0;
  $("factFee").textContent = promoAvailable() ? "Entrega grátis no 1º pedido"
    : !fees.length ? "Entrega a combinar" : max === 0 ? "Entrega grátis" : min === max ? `Entrega ${brl(min)}` : `Entrega a partir de ${brl(minPaid)}`;
}

function openPromo() {
  $("promo").hidden = false; document.body.classList.add("lock");
  $("promoCard").focus({ preventScroll: true });
}
function closePromo() {
  $("promo").hidden = true;
  if ($("flow").hidden) document.body.classList.remove("lock");
}
function maybePromo() {
  if (!promoAvailable() || promo.accepted) return;
  if (promo.refusedAt && Date.now() - promo.refusedAt < 24 * 3600 * 1000) return;
  openPromo();
}
$("promoYes").addEventListener("click", () => {
  promo = { ...promo, accepted: true, at: Date.now() }; delete promo.refusedAt; savePromo();
  closePromo(); renderPromoChip();
  openFlow("profile");
});
const refusePromo = () => {
  promo = { ...promo, refusedAt: Date.now() }; savePromo();
  closePromo();
  setTimeout(autoInstall, 600); // o convite para instalar vem depois da promoção
};
$("promoNo").addEventListener("click", refusePromo);
// Regra do CHICABA: sem fechar com um clique fora; dois cliques rápidos fora contam como "Recusar".
$("promo").addEventListener("dblclick", (e) => { if (e.target === $("promo")) refusePromo(); });
$("f-phone").addEventListener("input", () => {
  renderPromoChip(); if (!$("flow").hidden) renderFlow();
  clearTimeout(eligTimer); eligTimer = setTimeout(() => checkEligibility(), 500);
  clearTimeout(creditTimer); creditTimer = setTimeout(refreshCredit, 600);
});

// A loja começou do zero: este celular esquece os pedidos de antes e volta a valer o 1º pedido.
function forgetBefore(resetAt) {
  if (!resetAt || load(RESET_KEY, 0) >= resetAt) return;
  history = history.filter((h) => h.at && new Date(h.at).getTime() >= resetAt); save(HIST_KEY, history);
  if (!history.length) { localStorage.removeItem(LAST_KEY); promo = {}; savePromo(); }
  save(RESET_KEY, resetAt);
}

// ---------- movimento do site ----------
// Conta uma vez por visita em que etapa a pessoa chegou. Vai só o nome da etapa, nada da pessoa.
function countStep(passo) {
  try {
    const seen = JSON.parse(sessionStorage.getItem("uba-passos") || "[]");
    if (seen.includes(passo)) return;
    sessionStorage.setItem("uba-passos", JSON.stringify([...seen, passo]));
    fetch("/api/passos", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passo }) }).catch(() => {});
  } catch { /* contagem nunca atrapalha o pedido */ }
}
// Veio do Instagram pelo botão "abrir no navegador": a sacola continua de onde parou.
function bagFromLink() {
  const raw = new URLSearchParams(location.search).get("sacola");
  if (!raw) return false;
  window.history.replaceState(null, "", location.pathname);
  let any = false;
  for (const part of raw.split(",").slice(0, 60)) {
    const [id, n] = part.split(":"); const qty = Math.min(200, Math.trunc(Number(n)));
    if (byId(id)?.available && qty > 0) { cart[id] = Math.min(qty, maxQty(byId(id))); any = true; }
  }
  return any;
}

// ---------- início ----------
let cameWithBag = false;
async function boot() {
  try {
    const r = await fetch("/api/config", { cache: "no-store" });
    const data = await r.json();
    settings = normalizeSettings(data.settings);
    online = Boolean(data.database);
    forgetBefore(settings.resetAt);
    pixOnline = Boolean(data.pixOnline);
  } catch { online = false; }
  status = storeStatus(settings);
  cameWithBag = bagFromLink(); countStep("abriu"); if (inApp) countStep("abriu_rede");
  for (const id of Object.keys(cart)) { const m = byId(id); if (!m || !m.available) { delete cart[id]; delete notes[id]; } else cart[id] = Math.min(cart[id], maxQty(m)); }
  save(CART_KEY, cart); save(NOTES_KEY, notes);
  renderStore(); renderCats(); renderFeat(); renderMenu(); fillBairros(); fillMe(); renderProfile(); renderBag(); renderOrders();
  observeGroups();
  syncSuper();
  renderPromoChip(); checkEligibility(); refreshCredit();
  if (cameWithBag && count()) { countStep("sacola"); openFlow("order"); } else maybePromo();
  refreshOrders();
  // 30 s normalmente; a cada 6 s quando o pedido já saiu (para o aviso de chegada aparecer na hora).
  let polls = 0;
  setInterval(() => { polls += 1; if (polls % 5 === 0 || history.some((h) => h.status === "saiu")) refreshOrders(); }, 6000);
}

function renderStore() {
  const st = $("state");
  st.classList.toggle("closed", !status.open);
  let msg;
  if (status.open) msg = status.closesAt ? `Aberto agora · até ${status.closesAt}h` : "Aberto agora";
  else if (status.next) msg = `Fechado · abre ${status.next.label} às ${status.next.opens}h`;
  else msg = "Fechado agora";
  st.querySelector("span").textContent = msg;

  updateFeeFact();
  $("factPay").textContent = pixOnline ? "Pix no app ou na entrega" : "Pague na entrega";
  if (settings.minOrder) {
    $("facts").insertAdjacentHTML("beforeend", `<li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8Z" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>Pedido mín. ${brl(settings.minOrder)}</span></li>`);
  }
  if (settings.notice) { $("notice").textContent = settings.notice; $("notice").hidden = false; $("infoNotice").textContent = settings.notice; $("infoNotice").hidden = false; }
  $("bellDot").hidden = !settings.notice;
  $("hours").innerHTML = [2, 3, 4, 5, 6, 0, 1].map((d) => {
    const h = settings.hours[d];
    return `<div class="${d === status.today ? "today" : ""}"><b>${d === status.today ? "Hoje" : DAY_NAMES[d]}</b><span>${h ? `${h[0]}h às ${h[1]}h` : "sem entrega"}</span></div>`;
  }).join("");
  $("profHours").textContent = msg;
  $("bagStoreState").textContent = msg;
  if (settings.whatsapp) { $("waHelp").href = `https://wa.me/${settings.whatsapp}`; $("profWa").href = `https://wa.me/${settings.whatsapp}`; }
}

// ---------- cardápio ----------
const groupsWithItems = () => settings.groups.filter((g) => settings.menu.some((m) => m.group === g.id));

function renderCats() {
  $("cats").innerHTML = groupsWithItems().map((g, i) => {
    const first = settings.menu.find((m) => m.group === g.id && m.available) || settings.menu.find((m) => m.group === g.id);
    return `<button type="button" class="cat${i === 0 ? " on" : ""}" data-cat="${g.id}"><span class="ring"><img src="${esc(first.img)}" alt="" width="60" height="60" loading="lazy"></span>${esc(g.title)}</button>`;
  }).join("");
}

// Com desconto: preço novo em verde, o antigo cortado e quanto a pessoa economiza.
const hasPromo = (m) => priceOf(m) < m.price && !(m.superOff && !m.combo);
const comboList = (m) => m.combo.map((p) => { const f = byId(p.id); return f ? `<span class="cb-it"><b>${p.qty}×</b> ${esc(itemName(f))}</span>` : ""; }).join("");
// Combo: preço real cortado em cima e o preço do combo embaixo.
const priceHtml = (m) => (hasPromo(m) && m.combo ? `<span class="p-real">Preço real <s>${brl(m.price)}</s></span><span class="p-new">${brl(priceOf(m))}</span> <span class="p-off">−${brl(m.price - priceOf(m))}</span>` : hasPromo(m) ? `<span class="p-new">${brl(priceOf(m))}</span> <s>${brl(m.price)}</s> <span class="p-off">−${brl(m.price - priceOf(m))}</span>` : brl(m.price));
const priceLabel = (m) => (hasPromo(m) ? `de ${brl(m.price)} por ${brl(priceOf(m))}` : brl(m.price));

function renderFeat() {
  // Os 6 primeiros que têm; o esgotado que estaria entre eles continua aparecendo, em cinza, no fim.
  // Combo só aparece na parte Combos.
  const flavors = settings.menu.filter((m) => !m.combo);
  const have = flavors.filter((m) => m.available).slice(0, 6);
  const last = flavors.indexOf(have.at(-1));
  const picks = have.length ? [...have, ...flavors.slice(0, have.length < 6 ? undefined : last).filter((m) => !m.available)] : [];
  $("featBlock").hidden = !picks.length;
  $("feat").innerHTML = picks.map((m) => `<button type="button" class="feat-card${m.available ? "" : " off"}" data-item="${m.id}">
    ${outTag(m)}<img src="${esc(m.img)}" alt="" width="150" height="150" loading="lazy">
    <div class="fb">${m.super && m.available && !m.superOff ? '<span class="super-tag">🔥 1ª compra</span>' : ""}<div class="fn">${esc(m.cobertura)}</div><div class="fr">${esc(withText(m))}</div><div class="fp">${m.available ? priceHtml(m) : `<span class="soon">${soonText(m)}</span>`}</div></div></button>`).join("");
}

function row(m) {
  const q = cart[m.id] || 0;
  return `<article class="row-item${m.available ? "" : " off"}" id="it-${m.id}" data-name="${esc(norm(`${m.cobertura} ${m.recheio}`))}">
    <button type="button" class="ri-main" data-item="${m.id}" aria-label="${esc(itemName(m))}, ${m.available ? priceLabel(m) : m.combo && m.superOff ? soonText(m) : `esgotado. ${soonText(m)}`}">
      <span class="ri-txt">${superTag(m)}<span class="ri-name">${esc(m.cobertura)}</span>
        <span class="ri-desc">${m.combo ? comboList(m) : `recheio de <em>${esc(m.recheio.toLowerCase())}</em>`}</span>
        ${m.available ? `<span class="ri-price">${priceHtml(m)}</span>` : `<span class="soon">${soonText(m)}</span>`}</span>
      <span class="ri-ph">${outTag(m)}<img src="${esc(m.img)}" alt="" width="108" height="108" loading="lazy">${q ? `<span class="ri-qty">${q}</span>` : ""}</span>
    </button>
    ${m.available ? `<button type="button" class="ri-add" data-quick="${m.id}" aria-label="Adicionar 1 ${esc(itemName(m))}">${PLUS}</button>` : ""}
  </article>`;
}

function renderMenu() {
  $("menu").innerHTML = groupsWithItems().map((g) => {
    const items = settings.menu.filter((m) => m.group === g.id).sort((a, b) => Number(b.available) - Number(a.available));
    const [first, ...rest] = g.title.split(" ");
    return `<section class="block grp" id="g-${g.id}" data-group="${g.id}">
      <div class="grp-h"><h2>${esc(first)} <em>${esc(rest.join(" "))}</em></h2></div>
      ${g.sub ? `<p class="grp-sub">${esc(g.sub)}</p>` : ""}
      <div class="rows">${items.map(row).join("")}</div></section>`;
  }).join("");
}

function refreshRow(id) {
  const m = byId(id); const el = $(`it-${id}`);
  if (m && el) el.outerHTML = row(m);
  applySearch();
}

// realce da categoria conforme a rolagem
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    document.querySelectorAll(".cat").forEach((c) => c.classList.toggle("on", c.dataset.cat === e.target.dataset.group));
  }
}, { rootMargin: "-35% 0px -60% 0px" });
function observeGroups() { document.querySelectorAll(".grp").forEach((g) => io.observe(g)); }

// busca
function applySearch() {
  const q = norm($("search").value.trim());
  $("searchX").hidden = !q;
  $("featBlock").hidden = Boolean(q) || !settings.menu.some((m) => m.available && !m.combo);
  $("cats").hidden = Boolean(q);
  let any = false;
  document.querySelectorAll(".grp").forEach((g) => {
    let n = 0;
    g.querySelectorAll(".row-item").forEach((r) => { const hit = !q || r.dataset.name.includes(q); r.hidden = !hit; if (hit) n += 1; });
    g.hidden = n === 0; any ||= n > 0;
  });
  $("noResults").hidden = any;
}
$("search").addEventListener("input", applySearch);
const clearSearch = () => { $("search").value = ""; applySearch(); };
$("searchX").addEventListener("click", () => { clearSearch(); $("search").focus(); });
$("clearSearch").addEventListener("click", clearSearch);

// ---------- sacola: contas ----------
const count = () => Object.values(cart).reduce((s, n) => s + n, 0);
const subtotal = () => Object.entries(cart).reduce((s, [id]) => s + lineSum(id), 0);
function bairroValue() { const v = $("f-bairro").value; return v === OTHER ? $("f-bairro-other").value.trim() : v; }
function currentFee() { const b = bairroValue(); return b ? feeFor(settings, b) : null; }
// Pedido mínimo do bairro escolhido (o mínimo geral é conferido no buildOrder).
function minFor(b = bairroValue()) { return b ? bairroMin(settings, b) : 0; }
function minShort() {
  // Só faz sentido com alfajores na sacola e fechando pedido (em "Meus dados" não tem pedido).
  if (mode === "profile" || !count()) return null;
  const b = bairroValue(); const min = minFor(b);
  if (!min || currentFee() === null || subtotal() >= min) return null;
  return `No bairro ${findBairro(settings, b)?.bairro || b} o pedido mínimo é ${brl(min)}. Faltam ${brl(min - subtotal())}: que tal mais um alfajor?`;
}
// Taxa de verdade para o cliente: o frete grátis do 1º pedido zera a taxa do bairro.
function feeNow() { const f = currentFee(); return f !== null && f > 0 && promoActive() ? 0 : f; }
// grossTotal = itens + entrega; cartTotal = o que sobra depois do crédito do troco.
function grossTotal() { return Math.round((subtotal() + (feeNow() || 0)) * 100) / 100; }
function cartTotal() { return Math.round((grossTotal() - creditNow()) * 100) / 100; }
const creditLine = () => (creditNow() > 0 ? `<div class="credit-line"><span>Crédito do troco 💰</span><span>−${brl(creditNow())}</span></div>` : "");
// Célula da taxa nos totais: taxa riscada + "Grátis (1º pedido)" quando a promoção vale.
function feeCell(fee) {
  if (fee === null) return "—";
  if (fee > 0 && promoActive()) return `<s>${brl(fee)}</s><span class="free">Grátis (1º pedido)</span>`;
  return fee ? brl(fee) : "grátis";
}

function setQty(id, qty) {
  const m = byId(id);
  if (!m || !m.available) return;
  if (qty > maxQty(m)) toast("O super promocional é 1 por cliente.");
  qty = Math.max(0, Math.min(maxQty(m), qty));
  if (qty && m.super && m.combo && Object.keys(cart).some((k) => k !== id && byId(k)?.super && byId(k).combo)) { toast("Só dá para levar 1 super promocional. Tire o outro da sacola antes."); return; }
  if (qty) { cart[id] = qty; countStep("sacola"); } else { delete cart[id]; delete notes[id]; }
  save(CART_KEY, cart); save(NOTES_KEY, notes);
  refreshRow(id);
  renderBag();
  if (!$("flow").hidden) renderFlow();
}

function renderBag() {
  const n = count();
  $("bagCount").textContent = n;
  $("bagTotal").textContent = brl(subtotal());
  tabbar?.badge("bag", n ? String(n > 99 ? "99+" : n) : "");
  $("bagbar").hidden = n === 0 || view === "profile";
  $("app").classList.toggle("has-bag", !$("bagbar").hidden);
}

function bump() {
  for (const el of [document.querySelector('.ubt-item[data-k="bag"] .ubt-badge'), $("bagCount")].filter(Boolean)) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
}

// alfajor "voando" até a sacola
function flyFrom(img) {
  if (!img || reduced()) { bump(); return; }
  const target = (!$("bagbar").hidden ? $("bagbar").querySelector(".bag-ico") : document.querySelector('.ubt-item[data-k="bag"]')).getBoundingClientRect();
  const r = img.getBoundingClientRect();
  const f = document.createElement("img");
  f.src = img.currentSrc || img.src; f.className = "fly"; f.alt = "";
  const size = 56;
  f.style.left = `${r.left + r.width / 2 - size / 2}px`; f.style.top = `${r.top + r.height / 2 - size / 2}px`;
  document.body.append(f);
  const dx = target.left + target.width / 2 - (r.left + r.width / 2);
  const dy = target.top + target.height / 2 - (r.top + r.height / 2);
  requestAnimationFrame(() => requestAnimationFrame(() => { f.style.transform = `translate(${dx}px,${dy}px) scale(.35)`; f.style.opacity = ".5"; }));
  f.addEventListener("transitionend", () => { f.remove(); bump(); }, { once: true });
  setTimeout(() => f.remove(), 1200);
}

// ---------- folha do item ----------
let sheetItem = null;
let sheetQty = 1;

function openItem(id) {
  const m = byId(id);
  if (!m) return;
  sheetItem = m;
  const inCart = cart[id] || 0;
  sheetQty = inCart || 1;
  $("itImg").src = m.img; $("itImg").alt = m.combo ? itemName(m) : `Alfajor de ${m.cobertura} com recheio de ${m.recheio}`;
  $("itName").textContent = m.combo ? m.cobertura : itemName(m);
  if (m.combo) $("itDesc").innerHTML = superTag(m) + comboList(m); else $("itDesc").textContent = `Alfajor artesanal de ${m.cobertura.toLowerCase()} com recheio de ${m.recheio.toLowerCase()}. Feito à mão pela UBA.`;
  $("itImg").classList.toggle("off", !m.available);
  if (m.available) $("itPrice").innerHTML = priceHtml(m); else $("itPrice").textContent = soonText(m);
  $("itNote").value = notes[id] || ""; noteCount();
  $("itNote").closest(".item-body").querySelector(".obs-label").hidden = !m.available;
  $("itNote").hidden = !m.available;
  $("itemScroll").scrollTop = 0;
  syncItemBar();
  showSheet($("itemSheet"), $("itemScrim"));
}
function syncItemBar() {
  const m = sheetItem; const inCart = cart[m.id] || 0;
  $("itQty").textContent = sheetQty;
  $("itMinus").disabled = sheetQty <= (inCart ? 0 : 1); $("itPlus").disabled = sheetQty >= maxQty(m);
  const add = $("itAdd");
  add.disabled = false;
  if (!m.available) { $("itAddTxt").textContent = m.combo && m.superOff ? soonText(m) : "Esgotado agora"; $("itAddTotal").textContent = ""; add.disabled = true; return; }
  if (inCart && sheetQty === 0) { $("itAddTxt").textContent = "Remover da sacola"; $("itAddTotal").textContent = ""; return; }
  $("itAddTxt").textContent = inCart ? "Atualizar" : "Adicionar";
  $("itAddTotal").textContent = brl(lineSum(m.id, { ...cart, [m.id]: sheetQty }));
}
const noteCount = () => { $("itNoteCount").textContent = `${$("itNote").value.length}/100`; };
$("itNote").addEventListener("input", noteCount);
$("itMinus").addEventListener("click", () => { sheetQty = Math.max(0, sheetQty - 1); syncItemBar(); });
$("itPlus").addEventListener("click", () => { sheetQty = Math.min(maxQty(sheetItem), sheetQty + 1); syncItemBar(); });
$("itAdd").addEventListener("click", () => {
  const m = sheetItem; const had = cart[m.id] || 0;
  const note = $("itNote").value.trim();
  if (sheetQty && note) notes[m.id] = note; else delete notes[m.id];
  setQty(m.id, sheetQty);
  hideSheet($("itemSheet"), $("itemScrim"));
  if (sheetQty > had) flyFrom($("itImg"));
  else if (!sheetQty) toast("Removido da sacola");
});

function showSheet(sheet, scrim) {
  scrim.hidden = false; sheet.hidden = false; document.body.classList.add("lock");
  requestAnimationFrame(() => requestAnimationFrame(() => { scrim.classList.add("show"); sheet.classList.add("show"); }));
  sheet.querySelector("button, textarea")?.focus({ preventScroll: true });
}
function hideSheet(sheet, scrim) {
  sheet.classList.remove("show"); scrim.classList.remove("show"); sheet.style.transform = "";
  setTimeout(() => { sheet.hidden = true; scrim.hidden = true; if ($("flow").hidden) document.body.classList.remove("lock"); }, reduced() ? 0 : 340);
}
document.querySelectorAll("[data-close-item]").forEach((b) => b.addEventListener("click", () => hideSheet($("itemSheet"), $("itemScrim"))));
// Regra do CHICABA: janelas não fecham com um clique fora, só pelo X/botões ou dois cliques rápidos fora.
$("itemScrim").addEventListener("dblclick", () => hideSheet($("itemSheet"), $("itemScrim")));
$("infoScrim").addEventListener("dblclick", () => hideSheet($("sheet-info"), $("infoScrim")));
document.querySelectorAll("[data-close-info]").forEach((b) => b.addEventListener("click", () => hideSheet($("sheet-info"), $("infoScrim"))));
const openInfo = () => showSheet($("sheet-info"), $("infoScrim"));

// arrastar para baixo fecha a folha do item
(function dragToClose(sheet, handleSel) {
  let y0 = null; let dy = 0; let t0 = 0;
  const start = (e) => {
    const onHandle = e.target.closest(handleSel);
    const atTop = $("itemScroll").scrollTop <= 0 && e.target.closest(".item-ph");
    if (!onHandle && !atTop) return;
    y0 = e.clientY; dy = 0; t0 = performance.now(); sheet.classList.add("drag");
    sheet.setPointerCapture?.(e.pointerId);
  };
  const move = (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
  const end = () => {
    if (y0 === null) return;
    sheet.classList.remove("drag");
    const fast = dy / Math.max(1, performance.now() - t0) > 0.6;
    if (dy > 120 || (fast && dy > 30)) hideSheet(sheet, $("itemScrim"));
    else sheet.style.transform = "";
    y0 = null;
  };
  sheet.addEventListener("pointerdown", start);
  sheet.addEventListener("pointermove", move);
  sheet.addEventListener("pointerup", end);
  sheet.addEventListener("pointercancel", end);
})($("itemSheet"), "#itemGrab");

// ---------- cliques gerais ----------
document.addEventListener("click", (e) => {
  const quick = e.target.closest("[data-quick]");
  if (quick) {
    const id = quick.dataset.quick;
    setQty(id, (cart[id] || 0) + 1);
    flyFrom($(`it-${id}`)?.querySelector(".ri-ph img"));
    return;
  }
  const item = e.target.closest("[data-item]");
  if (item) { openItem(item.dataset.item); return; }
  const cat = e.target.closest("[data-cat]");
  if (cat) {
    const g = $(`g-${cat.dataset.cat}`);
    if (g) window.scrollTo({ top: g.getBoundingClientRect().top + window.scrollY - 70, behavior: reduced() ? "auto" : "smooth" });
    return;
  }
  const go = e.target.closest("[data-go]");
  if (go) { goView(go.dataset.go); return; }
  if (e.target.closest("[data-bag]")) { openFlow("order"); return; }
  if (e.target.closest("[data-open-info]")) { openInfo(); return; }
  const edit = e.target.closest("[data-edit]");
  if (edit) { skippedEntrega = false; goStep(Number(edit.dataset.edit), true); return; }
  const rep = e.target.closest("[data-repeat]");
  if (rep) { repeatOrder(Number(rep.dataset.repeat)); return; }
  const tr = e.target.closest("[data-track]");
  if (tr) { const h = history.find((x) => x.id === Number(tr.dataset.track)); if (h) showDone(h, false); }
});
$("state").addEventListener("click", openInfo);
$("bell").addEventListener("click", openInfo);

/* tema claro/escuro: segue o celular até o cliente escolher no botão */
const temaMQ = window.matchMedia("(prefers-color-scheme: dark)");
function temaSalvo() { try { const t = localStorage.getItem("uba-tema"); return t === "claro" || t === "escuro" ? t : null; } catch { return null; } }
function aplicaTema(t) {
  document.documentElement.dataset.tema = t;
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = t === "escuro" ? "#1a1230" : "#5a2bc4";
}
temaMQ.addEventListener("change", (e) => { if (!temaSalvo()) aplicaTema(e.matches ? "escuro" : "claro"); });
$("temaBtn").addEventListener("click", () => {
  const novo = document.documentElement.dataset.tema === "escuro" ? "claro" : "escuro";
  try { localStorage.setItem("uba-tema", novo); } catch {}
  aplicaTema(novo);
});
$("bagbar").addEventListener("click", () => openFlow("order"));
$("addrChip").addEventListener("click", () => openFlow("profile"));
$("editProfile").addEventListener("click", () => openFlow("profile"));

// Barra de abas "liquid glass" (igual à do Entregador/Central, sem subpastas): cada aba navega direto.
tabbar = mountTabbar($("tabbarHost"), {
  active: () => view,
  tabs: [
    { key: "home", label: "Início", icon: "home", run: () => goView("home") },
    { key: "orders", label: "Pedidos", icon: "orders", run: () => goView("orders") },
    { key: "bag", label: "Sacola", icon: "bag", run: () => openFlow("order") },
    { key: "profile", label: "Perfil", icon: "profile", run: () => goView("profile") },
  ],
});
renderBag();

function goView(v) {
  view = v;
  document.querySelectorAll(".view").forEach((el) => { el.hidden = el.dataset.view !== v; });
  tabbar?.refresh();
  window.scrollTo(0, 0);
  if (v === "orders") { renderOrders(); refreshOrders(); }
  if (v === "profile") renderProfile();
  renderBag();
}

// ---------- fluxo: sacola → entrega → pagamento ----------
const TITLES = { 1: "Sacola", 2: "Onde entregar?", 3: "Pagamento" };

function openFlow(m) {
  mode = m;
  const f = $("flow");
  f.hidden = false; document.body.classList.add("lock");
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.add("show")));
  if (mode === "profile") { $("steps").hidden = true; goStep(2); }
  else { $("steps").hidden = false; goStep(1); }
  setTimeout(() => $("back").focus({ preventScroll: true }), 50);
}
function closeFlow() {
  const f = $("flow");
  f.classList.remove("show");
  setTimeout(() => { f.hidden = true; document.body.classList.remove("lock"); }, reduced() ? 0 : 360);
  renderBag();
}

function goStep(s, backwards = false) {
  const prev = step; step = s; showErr("");
  document.querySelectorAll(".step").forEach((el) => {
    const on = Number(el.dataset.step) === step;
    el.hidden = !on;
    if (on) { el.classList.toggle("back", backwards || s < prev); el.style.animation = "none"; void el.offsetWidth; el.style.animation = ""; }
  });
  $("form").scrollTop = 0;
  renderFlow();
  // Pega a localização na hora, uma vez por pedido (o celular pede a permissão sozinho).
  if (mode === "order" && s >= 2) countStep(s === 2 ? "entrega" : "pagamento");
  if (s >= 2 && !geoAsked) { geoAsked = true; askGeo(); }
  if (s === 2) {
    const first = [...document.querySelectorAll('.step[data-step="2"] input')].find((i) => !i.value && !i.classList.contains("hidden"));
    first?.focus({ preventScroll: true });
  }
}

function renderFlow() {
  $("flowTitle").textContent = mode === "profile" ? "Meus dados" : TITLES[step];
  $("promoLine").hidden = !promoActive();
  $("entregaLead").textContent = mode === "profile" ? "Fica salvo neste aparelho para os próximos pedidos." : "Só falta saber pra onde levar.";
  document.querySelectorAll("#steps i").forEach((d) => {
    const n = Number(d.dataset.s); d.classList.toggle("ok", n < step); d.classList.toggle("cur", n === step);
  });
  renderLines(); renderTotals(); syncPayment();
  renderGeoHelp($("geoBox").classList.contains("err"));
  if (step === 3) renderAddr();
  const next = $("next");
  const empty = !count();
  const closedLabel = status.next ? `Fechado · abre ${status.next.label} às ${status.next.opens}h` : "Loja fechada agora";
  if (mode === "profile") { next.textContent = "Salvar"; next.disabled = false; return; }
  if (empty) next.textContent = "Escolha seus alfajores";
  else if (step === 3) next.textContent = status.open ? `Fazer pedido · ${brl(cartTotal())}` : closedLabel;
  else next.textContent = `Continuar`;
  next.disabled = empty || (step === 3 && !status.open);
}

const superNote = (m, n) => (!m.super || m.combo || boughtBefore() ? "" : pickIn(cart) !== m.id ? '<span class="ln-super">Preço normal: a super promo vale para 1 alfajor.</span>' : n > 1 ? '<span class="ln-super">🔥 Super promo em 1 unidade</span>' : '<span class="ln-super">🔥 Super promo</span>');
function renderLines() {
  const entries = Object.entries(cart);
  $("emptyBag").hidden = entries.length > 0;
  $("lines").innerHTML = entries.map(([id, n]) => {
    const m = byId(id);
    return `<div class="line"><img src="${esc(m.img)}" alt="" width="56" height="56">
      <div class="n">${esc(m.cobertura)}<small>${m.combo ? comboList(m) : `recheio de ${esc(m.recheio.toLowerCase())}`}</small>${superNote(m, n)}${notes[id] ? `<span class="ln-note">“${esc(notes[id])}”</span>` : ""}</div>
      <div class="line-right"><span class="lp">${lineSum(id) < m.price * n ? `<s>${brl(m.price * n)}</s> ` : ""}${brl(lineSum(id))}</span>
        <div class="qty"><button type="button" data-lminus="${id}" aria-label="Tirar um ${esc(itemName(m))}">${MINUS}</button><b>${n}</b><button type="button" data-lplus="${id}" aria-label="Pôr mais um ${esc(itemName(m))}">${PLUS}</button></div></div></div>`;
  }).join("");
}
$("lines").addEventListener("click", (e) => {
  const p = e.target.closest("[data-lplus]"); const mi = e.target.closest("[data-lminus]");
  if (p) { setQty(p.dataset.lplus, (cart[p.dataset.lplus] || 0) + 1); bump(); }
  if (mi) setQty(mi.dataset.lminus, (cart[mi.dataset.lminus] || 0) - 1);
});

function renderTotals() {
  if (mode === "profile") { $("totals").innerHTML = ""; return; }
  const fee = currentFee();
  if (step === 1 || !bairroValue()) {
    const known = bairroValue() && fee !== null;
    const min = known ? minFor() : 0;
    $("totals").innerHTML = `<div><span>Subtotal</span><span>${brl(subtotal())}</span></div>
      ${count() ? `<div class="hint"><span>${known ? `Entrega para ${esc(bairroValue())}` : "Taxa de entrega"}</span><span>${known ? feeCell(fee) : promoActive() ? '<span class="free">Grátis (1º pedido)</span>' : "no próximo passo"}</span></div>` : ""}
      ${count() && min ? `<div class="hint"><span>Pedido mínimo no bairro</span><span>${brl(min)}</span></div>` : ""}${known ? creditLine() : ""}`;
    return;
  }
  $("totals").innerHTML = `<div><span>Subtotal</span><span>${brl(subtotal())}</span></div>
    <div><span>Entrega</span><span>${feeCell(fee)}</span></div>${creditLine()}
    <div class="t"><span>Total</span><span>${brl(cartTotal())}</span></div>`;
}

function showErr(msg, field) {
  $("err").textContent = msg || "";
  document.querySelectorAll(".bad").forEach((el) => { if (el.id !== "changeInfo") el.classList.remove("bad"); });
  if (field) { const el = $(field); el?.classList.add("bad"); el?.focus({ preventScroll: true }); el?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }
}

function validateEntrega() {
  const v = (id) => $(id).value.trim();
  if (!myLoc) return ["Toque em Marcar minha localização. É com ela que o entregador chega até você.", "geoBox"];
  if (v("f-name").length < 2) return ["Qual é o seu nome?", "f-name"];
  if (v("f-phone").replace(/\D/g, "").length < 10) return ["Coloque seu WhatsApp com DDD, tipo (88) 9 9999-9999.", "f-phone"];
  if (v("f-street").length < 3) return ["Falta o nome da rua.", "f-street"];
  if (!v("f-number")) return ["Falta o número da casa (ou escreva S/N).", "f-number"];
  if (!$("f-bairro").value) return ["Escolha o seu bairro.", "f-bairro"];
  if (bairroValue().length < 2) return ["Digite o nome do seu bairro.", "f-bairro-other"];
  if (currentFee() === null) {
    const off = findBairro(settings, bairroValue());
    return [off ? `No momento não estamos entregando no bairro ${off.bairro}. Escolha outro bairro ou chame a gente no WhatsApp.` : "Ainda não entregamos nesse bairro. Chame a gente no WhatsApp.", "f-bairro"];
  }
  const short = minShort();
  if (short) return [short, null];
  return null;
}
function validatePagamento() {
  const method = document.querySelector('input[name="method"]:checked')?.value;
  const covered = grossTotal() > 0 && cartTotal() === 0;
  if (!method && !covered) return ["Escolha como vai pagar."];
  if (method === "dinheiro" && !document.querySelector('input[name="needsChange"]:checked')) return ["Precisa de troco? Marque sim ou não."];
  const { errors } = buildOrder(settings, readForm(), { pixOnline, firstOrder: promoActive(), credit: creditAvail(), firstBuy: !boughtBefore() });
  if (errors.length) return [errors[0], /troco/i.test(errors[0]) && $("changeMore").hidden === false ? "f-change" : null];
  return null;
}

$("next").addEventListener("click", () => {
  if (mode === "profile") {
    const bad = validateEntrega();
    if (bad) { showErr(bad[0], bad[1]); return; }
    saveMe(); renderProfile(); closeFlow(); toast("Dados salvos ✓");
    if (promo.accepted) checkEligibility(true).then((ok) => {
      if (ok === true) toast("Frete grátis guardado para o seu 1º pedido 🎁");
      else if (ok === false) toast("Este WhatsApp já fez pedido: o frete grátis é só do 1º.");
    });
    return;
  }
  if (step === 1) {
    if (!count()) return;
    // Mínimo do bairro já conhecido: avisa aqui mesmo, onde dá para pôr mais alfajores.
    const short = minShort();
    if (short) { showErr(short); return; }
    skippedEntrega = !validateEntrega(); // quem já pediu vai direto pro pagamento
    goStep(skippedEntrega ? 3 : 2);
  } else if (step === 2) {
    const bad = validateEntrega();
    if (bad) { showErr(bad[0], bad[1]); return; }
    saveMe(); skippedEntrega = false; goStep(3);
  } else {
    const bad = validatePagamento();
    if (bad) { showErr(bad[0], bad[1]); return; }
    submit();
  }
});
$("back").addEventListener("click", () => {
  if (mode === "profile" || step === 1) closeFlow();
  else goStep(step === 3 && skippedEntrega ? 1 : step - 1, true);
});
$("addMore").addEventListener("click", () => { closeFlow(); goView("home"); });
$("emptyGo").addEventListener("click", () => { closeFlow(); goView("home"); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("itemSheet").hidden) hideSheet($("itemSheet"), $("itemScrim"));
  else if (!$("sheet-info").hidden) hideSheet($("sheet-info"), $("infoScrim"));
  else if (!$("flow").hidden) closeFlow();
});

// ---------- entrega ----------
// Só os bairros ativos, em ordem alfabética.
function activeBairros() {
  return settings.fees.filter((f) => f.active !== false).sort((a, b) => a.bairro.localeCompare(b.bairro, "pt-BR", { sensitivity: "base" }));
}
function bairroLabel(f) {
  const fee = feeFor(settings, f.bairro);
  return `${f.bairro} · ${fee ? brl(fee) : "entrega grátis"}${f.min > 0 ? ` · mínimo ${brl(f.min)}` : ""}`;
}
function fillBairros() {
  const sel = $("f-bairro");
  const opts = activeBairros().map((f) => `<option value="${esc(f.bairro)}">${esc(f.bairro)}</option>`);
  if (!settings.fees.length || settings.allowOtherBairro) opts.push(`<option value="${OTHER}">${settings.fees.length ? "Outro bairro" : "Digitar meu bairro"}</option>`);
  sel.innerHTML = `<option value="">Escolha seu bairro…</option>${opts.join("")}`;
  if (!settings.fees.length) { sel.value = OTHER; sel.classList.add("hidden"); }
  syncBairro();
}
function syncBairro() { $("f-bairro-other").classList.toggle("hidden", $("f-bairro").value !== OTHER); }
$("f-bairro").addEventListener("change", () => { $("bairroOff").hidden = true; syncBairro(); if ($("f-bairro").value === OTHER) $("f-bairro-other").focus(); renderFlow(); });
$("f-bairro-other").addEventListener("input", renderFlow);

// ---------- localização (GPS) ----------
let myLoc = null;
let geoAsked = false;
// Aberto por dentro do Instagram, Facebook etc.: lá a localização costuma ser bloqueada.
const inApp = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|Line\/|WhatsApp|; wv\)/i.test(navigator.userAgent);
const onIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
// Leva a sacola junto no endereço (só os sabores e as quantidades, nenhum dado da pessoa).
function browserLink() {
  const bag = Object.entries(cart).map(([id, n]) => `${id}:${n}`).join(",");
  const path = `${location.host}/${bag ? `?sacola=${encodeURIComponent(bag)}` : ""}`;
  return onIOS ? `x-safari-https://${path}`
    : `intent://${path}#Intent;scheme=https;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(`https://${path}`)};end`;
}
// Pedido por escrito para quem não consegue marcar a localização; a pessoa manda o ponto pelo próprio WhatsApp.
function geoWaText() {
  const v = (id) => $(id).value.trim();
  const obs = Object.entries(notes).filter(([id, t]) => cart[id] && t).map(([id, t]) => `${itemName(byId(id))}: ${t}`).join(" | ");
  return ["*Pedido UBA Delivery*", ...Object.entries(cart).map(([id, n]) => `${n}x ${itemName(byId(id))} (${brl(lineSum(id))})`),
    `Subtotal: ${brl(subtotal())}`,
    v("f-name") && `Nome: ${v("f-name")}`,
    v("f-street") && `Endereço: ${v("f-street")}, ${v("f-number")}${v("f-complement") ? ` (${v("f-complement")})` : ""}`,
    bairroValue() && `Bairro: ${bairroValue()}`, obs && `Obs.: ${obs}`,
    "Não consegui marcar a localização no site. Vou mandar por aqui."].filter(Boolean).join("\n");
}
function renderGeoHelp(show) {
  const wa = Boolean(settings.whatsapp && mode !== "profile" && count() && status.open);
  $("geoHelp").hidden = !show || !(inApp || wa);
  $("geoOpen").hidden = !inApp; $("geoWa").hidden = !wa;
  $("geoOpen").textContent = onIOS ? "Abrir no Safari e continuar" : "Abrir no navegador e continuar";
}
$("geoOpen").addEventListener("click", () => { $("geoOpen").href = browserLink(); countStep("navegador"); });
$("geoWa").addEventListener("click", () => { $("geoWa").href = `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(geoWaText())}`; countStep("whatsapp"); });
$("geoOpen").href = $("geoWa").href = "#";
function renderGeo(state, msg) {
  renderGeoHelp(state === "err");
  const box = $("geoBox"), ok = !!myLoc && !state;
  box.classList.toggle("ok", ok); box.classList.toggle("busy", state === "busy"); box.classList.toggle("err", state === "err");
  $("geoActs").hidden = !ok;
  if (state === "busy") { $("geoTitle").textContent = "Pegando sua localização…"; $("geoSub").textContent = "Se o celular perguntar, toque em Permitir."; return; }
  if (state === "err") { $("geoTitle").textContent = "Não deu para pegar a localização"; $("geoSub").textContent = msg; return; }
  if (ok) {
    $("geoTitle").textContent = "Localização marcada ✓";
    $("geoSub").textContent = myLoc.acc ? `O entregador vai direto no ponto (precisão de uns ${myLoc.acc} m).` : "O entregador vai direto no ponto.";
    $("geoSee").href = mapsUrl({ location: myLoc });
    return;
  }
  $("geoTitle").textContent = "Marcar minha localização";
  $("geoSub").textContent = "Obrigatório. Peça de onde vai receber: o entregador vai direto no ponto do seu celular.";
}
function askGeo() {
  if (!navigator.geolocation) { renderGeo("err", "Este navegador não libera localização. Abra o site no Chrome ou no Safari."); return; }
  renderGeo("busy");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      myLoc = cleanLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy });
      renderGeo(myLoc ? "" : "err", "Tente de novo com a localização (GPS) ligada.");
      if (myLoc && $("geoBox").classList.contains("bad")) showErr("");
      if (myLoc) saveMe();
      if (step === 3) renderAddr();
    },
    (err) => { countStep("gps_falhou"); renderGeo("err", inApp ? `Este app não liberou a localização. Toque no botão abaixo e a sua sacola vai junto. Se não abrir, toque em ${onIOS ? "•••" : "⋮"} no canto da tela e escolha abrir no navegador.` : err.code === 1
      ? (isIOS ? "Você não permitiu. No iPhone: Ajustes › Privacidade › Serviços de Localização › Safari › Ao Usar o App. Depois toque aqui de novo."
        : "Você não permitiu. Toque no cadeado ao lado do endereço do site, libere a Localização e toque aqui de novo.")
      : "Ligue a localização (GPS) do celular e toque aqui de novo."); },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
  );
}
$("geoBtn").addEventListener("click", askGeo);
$("geoRedo").addEventListener("click", askGeo);

function fillMe() {
  const me = load(ME_KEY, {});
  myLoc = cleanLocation(me.location); renderGeo();
  for (const k of ["name", "phone", "street", "number"]) if (me[k]) $(`f-${k}`).value = me[k];
  const extra = [me.complement, me.reference].filter(Boolean).join(" · ");
  if (extra) $("f-complement").value = extra;
  $("bairroOff").hidden = true;
  if (me.bairro) {
    const listed = findBairro(settings, me.bairro);
    if (listed && listed.active !== false) $("f-bairro").value = listed.bairro;
    else if (listed) {
      // O bairro salvo foi desativado na Central: avisa e deixa escolher outro.
      $("f-bairro").value = "";
      $("bairroOff").textContent = `No momento não estamos entregando no bairro ${listed.bairro}. Escolha outro bairro ou chame a gente no WhatsApp.`;
      $("bairroOff").hidden = false;
    } else if (!settings.fees.length || settings.allowOtherBairro) { $("f-bairro").value = OTHER; $("f-bairro-other").value = me.bairro; }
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
    bairro: bairroValue(), complement: $("f-complement").value.trim(), reference: "", location: myLoc,
    pay: withPay ? { method: f.get("method"), changeVia: f.get("changeVia"), changeKey: f.get("changeKey") || "" } : prev.pay,
  });
}

function renderProfile() {
  const me = load(ME_KEY, {});
  const name = (me.name || "").trim();
  $("avatar").textContent = name ? name.split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() : "🙂";
  $("profName").textContent = name ? `Olá, ${name.split(/\s+/)[0]}!` : "Olá!";
  $("profPhone").textContent = me.phone || "Seus dados ficam salvos só neste aparelho.";
  $("profAddr").textContent = me.street ? `${me.street}, ${me.number} · ${me.bairro}` : "Ainda não preenchido";
  $("addrChipText").textContent = me.street ? `${me.street}, ${me.number}` : "Informe seu endereço";
  renderCredit();
}

// ---------- pagamento ----------
$("form").addEventListener("change", (e) => {
  if (["method", "needsChange", "changeVia"].includes(e.target.name)) { showErr(""); syncPayment(); renderFlow(); }
});
$("f-change").addEventListener("input", syncPayment);
$("form").addEventListener("input", (e) => { if (e.target.classList.contains("bad")) showErr(""); });
$("form").addEventListener("submit", (e) => { e.preventDefault(); $("next").click(); });

function syncPayment() {
  const total = cartTotal();
  const covered = grossTotal() > 0 && total === 0;
  const opts = paymentOptions(settings, grossTotal(), pixOnline);
  $("creditUse").hidden = creditAvail() <= 0;
  $("creditUseSub").textContent = useCredit ? `${brl(creditNow())} de desconto neste pedido (você tem ${brl(creditAvail())})` : `Desligado: ${brl(creditAvail())} ficam guardados para depois`;
  $("payCovered").hidden = !covered; $("payBox").hidden = covered; $("payHead").hidden = covered;
  $("optPixOnline").hidden = !opts.online;
  document.querySelectorAll(".pay .offline").forEach((l) => { l.hidden = opts.onlyOnline; });
  const checked = document.querySelector('input[name="method"]:checked');
  if (checked && checked.closest("label").hidden) checked.checked = false;
  let hint = "";
  if (pixOnline && opts.onlyOnline) hint = `Pedidos a partir de ${brl(settings.onlineOnlyFrom)}: só Pix pelo app.`;
  else if (pixOnline && !opts.online) hint = `Pix pelo app a partir de ${brl(settings.pixOnlineMin)}.`;
  $("payHint").textContent = hint; $("payHint").hidden = !hint;

  const method = document.querySelector('input[name="method"]:checked')?.value;
  const needs = document.querySelector('input[name="needsChange"]:checked')?.value === "sim";
  const via = document.querySelector('input[name="changeVia"]:checked')?.value;
  $("changeBox").hidden = method !== "dinheiro" || covered;
  $("changeMore").hidden = !needs;
  $("changeKeyBox").hidden = via !== "pix";
  const info = $("changeInfo");
  const forValue = Number(String($("f-change").value || "").replace(/\./g, "").replace(",", "."));
  info.classList.remove("bad");
  if (!forValue) info.textContent = "";
  else if (forValue <= total) { info.textContent = `Precisa ser mais que o total (${brl(total)}).`; info.classList.add("bad"); }
  else if (via === "credito" && forValue - total > CREDIT_MAX_CHANGE + 0.001) { info.textContent = `Crédito de troco vai até ${brl(CREDIT_MAX_CHANGE)}. Escolha outra forma de receber.`; info.classList.add("bad"); }
  else if (via === "credito") info.textContent = `${brl(forValue - total)} fica de crédito para a sua próxima compra 💰`;
  else info.textContent = `Seu troco: ${brl(forValue - total)} ${via === "pix" ? "no seu Pix" : "em dinheiro"}`;
}

function readForm() {
  const f = new FormData($("form"));
  const itemNotes = Object.entries(notes).filter(([id]) => cart[id]).map(([id, t]) => `${itemName(byId(id))}: ${t}`);
  const pick = byId(pickIn(cart));
  return {
    superOk: Boolean(pick && !pick.combo),
    customer: {
      name: f.get("name"), phone: f.get("phone"), street: f.get("street"), number: f.get("number"),
      bairro: bairroValue(), complement: f.get("complement"), reference: "", location: myLoc,
    },
    items: Object.entries(cart).map(([id, qty]) => ({ id, qty })),
    ...(promoActive() ? { promo: PROMO_FIRST } : {}),
    ...(useCredit ? {} : { useCredit: false }),
    payment: {
      method: f.get("method"),
      needsChange: f.get("needsChange") === "sim" ? true : f.get("needsChange") === "nao" ? false : undefined,
      changeFor: String(f.get("changeFor") || "").replace(/\./g, "").replace(",", "."),
      changeVia: f.get("changeVia"),
      changeKey: f.get("changeKey"),
    },
    bairroAsk: true,
    ...(bairroSure === geoSpot() ? { bairroOk: true } : {}),
    notes: [String(f.get("notes") || "").trim(), ...itemNotes].filter(Boolean).join(" | "),
  };
}

function renderAddr() {
  const c = readForm().customer;
  $("addrText").innerHTML = `<b>${esc(c.street)}, ${esc(c.number)}</b>${esc(c.bairro)}${c.complement ? ` · ${esc(c.complement)}` : ""}<br>${esc(c.name)}${c.location ? '<br><span class="addr-geo">📍 Localização marcada</span>' : ""}`;
}
$("noteToggle").addEventListener("click", () => { $("noteBox").hidden = false; $("noteToggle").hidden = true; $("f-notes").focus(); });

// O GPS caiu em outro bairro (taxa maior): o cliente troca ou garante que o bairro dele está certo.
let geoSuggest = null;
let bairroSure = ""; // bairro + ponto do GPS que o cliente já garantiu
const geoSpot = () => `${bairroValue()}|${myLoc?.lat}|${myLoc?.lng}`;
const closeGeo = () => hideSheet($("sheet-geo"), $("geoScrim"));
function askBairro(s) {
  geoSuggest = s;
  const mine = bairroValue();
  $("bairroText").innerHTML = s.active
    ? `Você escolheu <b>${esc(mine)}</b>, mas a sua localização aparece no bairro <b>${esc(s.bairro)}</b>, com entrega de <b>${brl(s.fee)}</b>.`
    : `Você escolheu <b>${esc(mine)}</b>, mas a sua localização aparece no bairro <b>${esc(s.bairro)}</b>, onde ainda não entregamos.`;
  $("geoSwap").hidden = !s.active;
  $("geoSwap").textContent = `Mudar para ${s.bairro}`;
  $("geoKeep").textContent = `Meu bairro é ${mine} mesmo`;
  showSheet($("sheet-geo"), $("geoScrim"));
}
$("geoX").addEventListener("click", closeGeo);
$("geoScrim").addEventListener("dblclick", closeGeo);
$("geoSwap").addEventListener("click", () => {
  $("f-bairro").value = geoSuggest.bairro; syncBairro(); saveMe(true); closeGeo(); renderFlow();
  toast("Bairro trocado. Confira o total e envie.");
});
$("geoKeep").addEventListener("click", () => { bairroSure = geoSpot(); closeGeo(); submit(); });

async function submit() {
  if (!myLoc) { skippedEntrega = false; goStep(2, true); showErr("Toque em Marcar minha localização. É com ela que o entregador chega até você.", "geoBox"); return; }
  // Confere de novo com o servidor se este WhatsApp ainda tem o frete grátis, antes de mostrar o total final.
  if (promo.accepted) { await checkEligibility(true); if (!$("flow").hidden) renderFlow(); }
  const input = readForm();
  const check = buildOrder(settings, input, { pixOnline, firstOrder: promoActive(), credit: creditAvail(), firstBuy: !boughtBefore() });
  if (check.errors.length) { showErr(check.errors[0]); return; }
  saveMe(true); renderProfile();
  const btn = $("next");
  btn.disabled = true; btn.textContent = "Enviando seu pedido…";
  try {
    if (!online) throw Object.assign(new Error("offline"), { offline: true });
    const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    const data = await r.json().catch(() => ({}));
    if (r.status === 503) throw Object.assign(new Error("offline"), { offline: true });
    if (r.status === 409 && data.suggest) { askBairro(data.suggest); return; }
    if (!r.ok) refreshCredit(); // já comprou antes: o super promocional sai da sacola com aviso
    if (!r.ok) throw new Error(data.error || "Não deu pra enviar agora. Tente de novo.");
    countStep("pedido");
    const entry = { id: data.id, token: data.token, order: data.order, at: data.createdAt, pix: data.pix, status: "novo" };
    history = [entry, ...history.filter((h) => h.id !== entry.id)].slice(0, 20);
    save(HIST_KEY, history); save(LAST_KEY, entry);
    if (data.order?.promo) { promo.used = true; savePromo(); }
    if (data.order?.creditUsed) setCredit(input.customer.phone, Math.max(0, creditAvail() - data.order.creditUsed));
    refreshCredit();
    renderPromoChip();
    const bought = Object.keys(cart);
    cart = {}; notes = {}; save(CART_KEY, cart); save(NOTES_KEY, notes);
    $("f-notes").value = ""; $("noteBox").hidden = true; $("noteToggle").hidden = false;
    bought.forEach(refreshRow);
    syncSuper(); closeFlow(); renderBag(); renderOrders();
    step = 1;
    showDone(entry, true);
  } catch (error) {
    if (error.offline && settings.whatsapp) {
      // Sem banco: o pedido vai direto pelo WhatsApp da UBA.
      window.open(`https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(whatsappText(check.order))}`, "_blank");
      toast("Abrimos o WhatsApp com o seu pedido. É só enviar!");
    } else showErr(error.offline ? "Não deu pra enviar agora. Chame a gente no WhatsApp." : error.message);
  } finally {
    if (!$("flow").hidden) renderFlow();
  }
}

// ---------- pedido feito / acompanhar ----------
const STEPS = [
  ["novo", "Pedido enviado"], ["confirmado", "Confirmado pela UBA"], ["preparando", "Separando seus alfajores"],
  ["saiu", "Saiu para entrega"], ["entregue", "Entregue"],
];
let poll = null;
let tracking = null;

function confetti() {
  if (reduced()) return;
  const box = $("confetti"); box.innerHTML = "";
  const colors = ["#ffcf3f", "#ffffff", "#c9b6ff", "#ff9ec4", "#7be0a8"];
  for (let i = 0; i < 46; i += 1) {
    const c = document.createElement("i");
    c.style.left = `${Math.random() * 100}%`;
    c.style.background = colors[i % colors.length];
    c.style.setProperty("--x", `${(Math.random() - 0.5) * 160}px`);
    c.style.setProperty("--r", `${(Math.random() > 0.5 ? 1 : -1) * (360 + Math.random() * 540)}deg`);
    c.style.setProperty("--d", `${1.8 + Math.random() * 1.4}s`);
    c.style.setProperty("--delay", `${Math.random() * 0.5}s`);
    if (i % 3 === 0) { c.style.width = "9px"; c.style.height = "9px"; c.style.borderRadius = "50%"; }
    box.append(c);
  }
}

function showDone(entry, fresh) {
  tracking = entry;
  $("done").hidden = false; $("done").scrollTop = 0; document.body.classList.add("lock");
  $("doneTitle").textContent = fresh ? "Pedido feito!" : `Pedido #${entry.id}`;
  $("doneSub").textContent = fresh ? `Número #${entry.id}. A gente já está vendo.` : "Acompanhe aqui, a tela atualiza sozinha.";
  const mascot = document.querySelector(".done-mascot");
  mascot.style.animation = "none"; void mascot.offsetWidth; mascot.style.animation = "";
  if (fresh) confetti(); else $("confetti").innerHTML = "";
  const o = entry.order;
  $("doneTotals").innerHTML = o.items.map((i) => `<div><span>${i.qty}× ${esc(i.name)}</span><span>${brl(i.total)}</span></div>`).join("")
    + `<div><span>Entrega</span><span>${o.promo ? '<span class="free">Grátis (1º pedido) 🎁</span>' : o.fee ? brl(o.fee) : "grátis"}</span></div>`
    + (o.creditUsed ? `<div class="credit-line"><span>Crédito do troco 💰</span><span>−${brl(o.creditUsed)}</span></div>` : "")
    + `<div class="t"><span>Total</span><span>${brl(o.total)}</span></div>`
    + `<div class="pm"><span>${esc(paymentText(o.payment))}</span></div>`;
  $("doneWa").hidden = !settings.whatsapp;
  if (settings.whatsapp) $("doneWa").href = `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(whatsappText(o, entry.id))}`;
  renderTimeline(entry.status || "novo", fresh, entry.payStage);
  renderPix(entry.pix);
  syncArrive();
  clearInterval(poll);
  const tick = async () => {
    const d = await track(entry);
    if (!d || tracking !== entry) return;
    renderTimeline(d.status, false, d.payStage);
    renderPix(d.status === "cancelado" ? null : d.pix);
    syncArrive();
    if (d.changeCredit > 0 && !entry.creditSeen) {
      entry.creditSeen = true; save(HIST_KEY, history);
      toast(`${brl(d.changeCredit)} ficou de crédito para o seu próximo pedido 💰`); refreshCredit();
    }
    if (d.status === "cancelado" && entry.order?.creditUsed) refreshCredit();
    if (FINAL.has(d.status)) clearInterval(poll);
  };
  tick(); poll = setInterval(tick, entry.pix && entry.pix.status !== "pago" ? 5000 : 15000);
}

async function track(entry) {
  try {
    const r = await fetch(`/api/track?id=${entry.id}&t=${encodeURIComponent(entry.token)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const d = await r.json();
    entry.status = d.status; if (d.pix) entry.pix = d.pix;
    entry.payStage = d.payStage || null; entry.arrivedAt = d.arrivedAt || null; entry.srv = { total: d.total, payment: d.payment, pix: d.storePix || "" };
    save(HIST_KEY, history);
    return d;
  } catch { return null; }
}

let pixCode = "";
let wasPaid = false;
function renderPix(pix) {
  const box = $("pixBox");
  if (!pix || !pix.payload) { box.hidden = true; return; }
  box.hidden = false;
  pixCode = pix.payload;
  const paid = pix.status === "pago";
  if (paid && !wasPaid && navigator.vibrate) navigator.vibrate(60);
  wasPaid = paid;
  box.classList.toggle("paid", paid);
  $("pixTitle").textContent = paid ? "Pix recebido!" : `Pague ${brl(pix.value)} com Pix`;
  $("pixSub").textContent = paid ? "Obrigada! Seu pagamento já caiu aqui." : "Leia o QR Code no app do seu banco ou copie o código.";
  if (pix.image && !paid) $("pixImg").src = `data:image/png;base64,${pix.image}`;
  $("pixImg").hidden = !pix.image;
}
$("pixCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(pixCode); toast("Código Pix copiado!"); } catch { toast("Não deu pra copiar. Use o QR Code."); }
});

function renderTimeline(current, fresh, stage) {
  if (current === "cancelado") {
    $("doneSub").textContent = "Este pedido foi cancelado. Se tiver dúvida, chame a gente no WhatsApp.";
    $("timeline").innerHTML = ""; return;
  }
  const at = STEPS.findIndex(([s]) => s === current);
  const tl = $("timeline");
  const cls = (s, i) => `${i <= at ? "on" : ""}${i === at ? " now" : ""}${i < at || s === "entregue" && i === at ? " ok" : ""}${s === "saiu" && stage && current === "saiu" ? " arrived" : ""}`;
  const text = (s, label) => s === "saiu" && current === "saiu" && stage && ARRIVED_TEXT[stage] ? ARRIVED_TEXT[stage] : label;
  const dots = (s, i) => i === at && s !== "entregue" ? '<span class="tl-dots" aria-hidden="true"><b></b><b></b><b></b></span>' : "";
  if (tl.children.length === STEPS.length) {
    // atualiza no lugar: a linha preenche e o check aparece com animação em vez de recriar tudo
    STEPS.forEach(([s, label], i) => {
      const li = tl.children[i];
      li.className = cls(s, i);
      li.querySelector(".tl-t").textContent = text(s, label);
      const has = li.querySelector(".tl-dots"), want = dots(s, i);
      if (has && !want) has.remove(); else if (!has && want) li.insertAdjacentHTML("beforeend", want);
    });
  } else {
    tl.innerHTML = STEPS.map(([s, label], i) => `<li class="${cls(s, i)}" style="--i:${i}"><i></i><span class="tl-t">${text(s, label)}</span>${dots(s, i)}</li>`).join("");
  }
  if (current === "saiu" && stage && ARRIVED_TEXT[stage]) $("doneSub").textContent = `${ARRIVED_TEXT[stage]} · a tela atualiza sozinha.`;
  else if (current === "entregue") $("doneSub").textContent = "Entregue! Bom apetite 💜";
  else if (!fresh && current !== "novo") $("doneSub").textContent = `${STATUS_LABEL[current]} · a tela atualiza sozinha.`;
}

function closeDone() {
  clearInterval(poll); tracking = null;
  $("done").hidden = true; document.body.classList.remove("lock");
  renderOrders(); syncArrive();
}
$("doneClose").addEventListener("click", () => { closeDone(); goView("home"); });
$("again").addEventListener("click", () => { closeDone(); goView("home"); });
$("trackLast").addEventListener("click", () => { const h = history.find((x) => !FINAL.has(x.status)); if (h) showDone(h, false); });

// ---------- meus pedidos ----------
const when = (iso) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Fortaleza" }).format(new Date(iso));

function renderOrders() {
  $("ordersEmpty").hidden = history.length > 0;
  $("ordersList").innerHTML = history.map((h) => {
    const st = h.status || "novo";
    const items = h.order.items.map((i) => `${i.qty}× ${esc(i.name)}`).join("<br>");
    return `<article class="ocard"><div class="oc-top"><img src="/assets/img/icon-192.png" alt="" width="44" height="44">
      <div><b>Pedido #${h.id}</b><small>${h.at ? when(h.at) : ""}</small></div><span class="ostat ${st}${h.payStage && st === "saiu" ? " arrived" : ""}">${stageLabel(h)}</span></div>
      <div class="oc-items">${items}</div><div class="oc-total">${brl(h.order.total)}</div>
      <div class="oc-acts"><button type="button" data-track="${h.id}">${FINAL.has(st) ? "Ver detalhes" : "Acompanhar"}</button><button type="button" class="rep" data-repeat="${h.id}">Repetir pedido</button></div></article>`;
  }).join("");
  const active = history.find((h) => !FINAL.has(h.status || "novo"));
  tabbar?.badge("orders", "", Boolean(active));
  $("trackLast").hidden = !active;
  if (active) $("trackLastText").textContent = `Pedido #${active.id} · ${stageLabel(active)}`;
}

async function refreshOrders() {
  const recent = history.filter((h) => !FINAL.has(h.status || "novo") && h.at && Date.now() - new Date(h.at).getTime() < 3 * 864e5).slice(0, 5);
  if (!recent.length) return;
  await Promise.all(recent.map(track));
  renderOrders();
  syncArrive();
}

// ---------- entregador chegou: pagar para receber ----------
// Aparece sozinho (mesmo se o cliente só abrir o app) enquanto o pedido estiver "chegou" e ainda não confirmado.
let arriveMinAt = 0;
let arriveId = null;
const waitingPay = () => history.find((h) => h.status === "saiu" && h.arrivedAt && (h.payStage === "aguardando" || h.payStage === "cliente_pagou") && h.srv
  && h.srv.payment?.method !== "credito" && h.srv.total > 0);
const money = (n) => brl(n);

function arriveBody(h, pre = "arrive") {
  const total = Number(h.srv.total);
  const p = h.srv.payment || {};
  const said = h.payStage === "cliente_pagou";
  const inline = pre === "pay";
  $(pre + "Id").textContent = `#${h.id}`;
  if (!inline) $("arriveTitle").textContent = "O entregador chegou!";
  $(pre + "Lead").textContent = said && inline ? "Avisamos o entregador ✓ — aguarde ele confirmar" : said ? "Você avisou que pagou. O entregador está conferindo e já entrega o seu pedido." : `Pague ${money(total)} ao entregador para receber o seu pedido.`;
  $(pre + "Amount").innerHTML = `<small>${said ? "Valor pago" : "Valor a pagar"}</small><b>${money(total)}</b>`;
  let how = "";
  if (p.method === "pix" || p.method === "pix_online") {
    const code = p.method === "pix_online" && h.pix?.payload ? h.pix.payload : "";
    const key = code || h.srv.pix || "";
    const paste = isPixCode(key);
    how = `<div class="ah-title">Pague no Pix</div>${key ? `<div class="ah-key" id="arriveKey">${esc(paste ? "Pix copia e cola" : key)}</div>
      ${paste ? `<div class="ah-sub">Copie, abra o app do seu banco e cole em <b>Pix copia e cola</b>.${code ? "" : ` Se o banco pedir o valor, digite <b>${money(total)}</b>.`}</div>` : settings.pixName ? `<div class="ah-sub">${esc(settings.pixName)}</div>` : ""}
      <button type="button" class="btn-ghost ah-copy" id="${pre}Copy">${paste ? "Copiar código Pix" : "Copiar chave"}</button>` : `<div class="ah-sub">Peça a chave Pix ao entregador.</div>`}`;
    arriveBody.copyText = key || "";
  } else if (p.method === "cartao") {
    how = `<div class="ah-title">Pague na maquininha do entregador</div><div class="ah-sub">Débito ou crédito, ele leva a maquininha.</div>`;
    arriveBody.copyText = "";
  } else {
    const troco = p.changeFor > 0 ? Number(p.change) || Math.max(0, p.changeFor - total) : 0;
    how = `<div class="ah-title">Tenha ${money(p.changeFor > 0 ? p.changeFor : total)} em mãos</div>
      ${p.changeFor > 0 ? `<div class="ah-sub">Você pediu troco para ${money(p.changeFor)} · troco de ${money(troco)}${p.changeVia === "credito" ? `<br>💰 Esse troco fica de crédito no app para o próximo pedido.` : p.changeVia === "pix" ? "<br>O troco vai por Pix." : ""}</div>` : `<div class="ah-sub">Sem troco: o valor certinho.</div>`}`;
    arriveBody.copyText = "";
  }
  // Combinou dinheiro ou cartão e na hora prefere Pix: o mesmo código fica à mão.
  if (!["pix", "pix_online"].includes(p.method) && h.srv.pix) {
    how += `<button type="button" class="btn-ghost ah-copy" id="${pre}Copy">Prefiro pagar no Pix · copiar</button>`;
    arriveBody.copyText = h.srv.pix;
  }
  $(pre + "How").innerHTML = how;
  $(pre + "Paid").hidden = said;
  $(pre + "Paid").disabled = false; $(pre + "Paid").textContent = "Já paguei";
  if (said) $(pre + "How").insertAdjacentHTML("beforeend", `<p class="arrive-wait"><span class="spin" aria-hidden="true"></span>Aguardando o entregador confirmar…</p>`);
  const copy = $(pre + "Copy");
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(arriveBody.copyText); toast("Copiado!"); copy.textContent = "Copiado ✓"; } catch { toast("Não deu pra copiar. Anote: " + arriveBody.copyText); }
  };
}

function syncArrive() {
  const h = waitingPay();
  const box = $("arrive");
  const onTrack = !$("done").hidden;
  const inline = !!h && onTrack && tracking && tracking.id === h.id;
  $("payNow").hidden = !inline;
  $("done").classList.toggle("paying", inline);
  if (inline) arriveBody(h, "pay");
  if (!h) {
    if (arriveId !== null) { arriveId = null; arriveMinAt = 0; document.body.classList.remove("lock-arrive"); }
    box.hidden = true; $("arrivePill").hidden = true;
    return;
  }
  const first = arriveId !== h.id;
  if (first) { arriveId = h.id; arriveMinAt = 0; if (navigator.vibrate) navigator.vibrate([200, 100, 200]); }
  // Dentro da tela do pedido não tem cartão nem pílula: o bloco de pagamento já está no topo da tela.
  if (onTrack) { box.hidden = true; $("arrivePill").hidden = true; document.body.classList.remove("lock-arrive"); return; }
  // Minimizado volta sozinho depois de um tempo (ou quando o cliente reabre o app), enquanto não pagar.
  if (arriveMinAt && Date.now() - arriveMinAt > 45000) arriveMinAt = 0;
  const open = !arriveMinAt;
  arriveBody(h);
  box.hidden = !open; $("arrivePill").hidden = open;
  document.body.classList.toggle("lock-arrive", open);
  if (open && first) setTimeout(() => $("arriveCard").focus({ preventScroll: true }), 50);
}
$("arriveMin").addEventListener("click", () => { arriveMinAt = Date.now(); syncArrive(); });
$("arrivePill").addEventListener("click", () => { arriveMinAt = 0; syncArrive(); });
// Fora do cartão: um clique não fecha (regra do CHICABA); dois cliques seguidos minimizam.
$("arrive").addEventListener("dblclick", (e) => { if (e.target === $("arrive")) { arriveMinAt = Date.now(); syncArrive(); } });
async function sendPaid(btn) {
  const h = waitingPay();
  if (!h) return;
  btn.disabled = true; btn.textContent = "Avisando…";
  try {
    const r = await fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: h.id, t: h.token, action: "paguei" }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Não deu pra avisar agora.");
    h.payStage = d.payStage; save(HIST_KEY, history);
    toast("Avisamos o entregador 💜"); renderOrders(); syncArrive();
  } catch (error) { toast(error.message); btn.disabled = false; btn.textContent = "Já paguei"; }
}
$("arrivePaid").addEventListener("click", () => sendPaid($("arrivePaid")));
$("payPaid").addEventListener("click", () => sendPaid($("payPaid")));
document.addEventListener("visibilitychange", () => { if (!document.hidden) { arriveMinAt = 0; refreshOrders(); } });

function repeatOrder(id) {
  const h = history.find((x) => x.id === id);
  if (!h) return;
  let added = 0; let missing = 0;
  for (const i of h.order.items) {
    const m = byId(i.id);
    if (m && m.available) { cart[i.id] = Math.min(maxQty(m), (cart[i.id] || 0) + i.qty); added += i.qty; refreshRow(i.id); } else missing += 1;
  }
  save(CART_KEY, cart); renderBag();
  if (!added) { toast("Esses sabores estão esgotados agora."); return; }
  toast(missing ? "Adicionamos o que tem hoje. Alguns sabores estão esgotados." : "Itens de volta na sacola!");
  bump(); openFlow("order");
}

// ---------- proteção das fotos (pedido do CHICABA) ----------
// Sem menu de "salvar imagem", sem copiar texto e sem zoom de pinça/duplo toque.
const editable = (t) => t && t.closest && t.closest("input, textarea, select, [contenteditable]");
document.addEventListener("contextmenu", (e) => { if (!editable(e.target)) e.preventDefault(); });
document.addEventListener("dragstart", (e) => { if (e.target.tagName === "IMG") e.preventDefault(); });
document.addEventListener("copy", (e) => { if (!editable(e.target)) e.preventDefault(); });
document.addEventListener("selectstart", (e) => { if (!editable(e.target)) e.preventDefault(); });
["gesturestart", "gesturechange"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

// ---------- app instalável ----------
// Pedido do CHICABA: o convite para instalar aparece logo na abertura, toda vez, até a pessoa instalar.
let installEvt = null;
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const iosSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|WhatsApp|Line\//i.test(ua);
const installed = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

function syncInstall() {
  const show = !installed();
  $("instBar").hidden = !show;
  $("installRow").hidden = !show;
}
function openInstall() {
  if (installed()) return;
  $("instNative").hidden = !installEvt;
  $("instIos").hidden = !!installEvt || !iosSafari;
  $("instIosOther").hidden = !!installEvt || !isIOS || iosSafari;
  $("instOther").hidden = !!installEvt || isIOS;
  showSheet($("sheet-inst"), $("instScrim"));
  if (!$("instIos").hidden) mgPlay(0);
}
// Animação (motion) do passo a passo no iPhone, em loop. A lista embaixo acende o passo que está passando.
const mg = $("mg"), mgCam = $("mgCam"), mgFinger = $("mgFinger"), mgCap = $("mgCap");
const instSteps = [...document.querySelectorAll("#instIosSteps li")];
const MG_STEPS = [
  { s: "0", t: 1, cap: "Toque nos 3 risquinhos ao lado do endereço", zoom: 1.5 },
  { s: "1", t: 2, cap: "Toque em Compartilhar", zoom: 1.45 },
  { s: "2", t: 3, cap: "Toque em Ver Mais", zoom: 1.4 },
  { s: "3", t: 4, cap: "Toque em Adicionar à Tela de Início", zoom: 1.4 },
  { s: "4", t: 5, cap: "Toque em Adicionar", zoom: 1.25, capBottom: true },
];
let mgTimers = [], mgRun = 0;
const mgWait = (ms, run) => new Promise((ok) => mgTimers.push(setTimeout(() => run === mgRun && ok(), ms)));
function mgStop() { mgRun++; mgTimers.forEach(clearTimeout); mgTimers = []; }
function mgPoint(el) {
  // posição do alvo dentro da "câmera" (sem contar transformações), para o dedo parar no lugar certo
  let x = el.offsetWidth / 2, y = el.offsetHeight / 2, n = el;
  while (n && n !== mgCam) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  return { x, y };
}
async function mgPlay(from = 0) {
  mgStop(); const run = mgRun;
  const W = $("mgScreen").offsetWidth, H = $("mgScreen").offsetHeight;
  for (let i = from; run === mgRun; i = (i + 1) % MG_STEPS.length) {
    const st = MG_STEPS[i];
    mg.dataset.s = st.s; mgCam.style.transform = "none";
    mg.querySelectorAll(".hot").forEach((e) => e.classList.remove("hot"));
    instSteps.forEach((li, k) => li.classList.toggle("on", k === i));
    mgCap.classList.add("swap");
    await mgWait(i === from ? 150 : 650, run);
    mgCap.querySelector("b").textContent = i + 1; mgCap.querySelector("span").textContent = st.cap;
    mgCap.classList.toggle("bottom", !!st.capBottom); mgCap.classList.remove("swap");
    const target = mg.querySelector(`[data-t="${st.t}"]`);
    const p = mgPoint(target);
    // câmera aproxima do alvo
    mgCam.style.transformOrigin = `${(p.x / W) * 100}% ${(p.y / H) * 100}%`;
    mgCam.style.transform = `scale(${st.zoom})`;
    // dedo entra e vai até o alvo (já com o zoom)
    const tx = p.x, ty = p.y;
    mgFinger.style.transition = "none"; mgFinger.style.opacity = "0";
    mgFinger.style.transform = `translate(${W * 0.62}px, ${H + 30}px)`;
    await mgWait(60, run);
    mgFinger.style.transition = ""; mgFinger.style.opacity = "1";
    mgFinger.style.transform = `translate(${tx}px, ${ty}px)`;
    await mgWait(1300, run);
    target.classList.add("hot"); mgFinger.classList.remove("tap"); void mgFinger.offsetWidth; mgFinger.classList.add("tap");
    await mgWait(650, run);
    mgFinger.style.opacity = "0";
    if (i === MG_STEPS.length - 1) {
      mgCam.style.transform = "none"; mg.dataset.s = "5";
      mgCap.classList.add("swap"); await mgWait(300, run);
      mgCap.querySelector("b").textContent = "✓"; mgCap.querySelector("span").textContent = "Pronto! A UBA fica na sua tela de início";
      mgCap.classList.remove("swap");
      await mgWait(2200, run);
    }
  }
}
instSteps.forEach((li, k) => li.addEventListener("click", () => mgPlay(k)));
const closeInstall = () => { hideSheet($("sheet-inst"), $("instScrim")); mgStop(); };
document.querySelectorAll("[data-close-inst]").forEach((b) => b.addEventListener("click", closeInstall));
$("instScrim").addEventListener("dblclick", closeInstall);
$("instBar").addEventListener("click", openInstall);
$("installRow").addEventListener("click", openInstall);
$("instGo").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice.catch(() => {});
  installEvt = null; closeInstall(); syncInstall();
});
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (!$("sheet-inst").hidden) openInstall(); });
window.addEventListener("appinstalled", () => { closeInstall(); syncInstall(); });
syncInstall();
// Abre o convite sozinho. Android: logo ao abrir (é um toque só). iPhone: no máximo a cada 2 minutos,
// porque lá é passo a passo e cansa (pedido do CHICABA); a faixa de cima fica balançando o tempo todo.
const INST_KEY = "uba-delivery-convite", IOS_GAP = 2 * 60 * 1000;
const busy = () => !$("flow").hidden || !$("itemSheet").hidden || !$("sheet-info").hidden || !$("sheet-inst").hidden || !$("promo").hidden;
function autoInstall() {
  if (installed() || busy()) return;
  if (isIOS) {
    const last = Number(localStorage.getItem(INST_KEY) || 0);
    if (Date.now() - last < IOS_GAP) return;
    localStorage.setItem(INST_KEY, String(Date.now()));
  }
  openInstall();
}

if (isIOS) setInterval(autoInstall, 20 * 1000);
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

// O convite para instalar só vem depois da promoção (se ela aparecer, o boot() a abre antes).
const booted = boot();
setTimeout(() => booted.finally(autoInstall), 2200);

// Altura do dock (sacola + abas) em variável CSS: a pílula "entregador chegou" fica sempre logo acima dele.
{
  const dock = document.querySelector(".dock");
  if (dock && "ResizeObserver" in window) new ResizeObserver(() => document.documentElement.style.setProperty("--dock-h", `${dock.offsetHeight}px`)).observe(dock);
}
