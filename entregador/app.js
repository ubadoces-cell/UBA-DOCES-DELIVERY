// UBA Entregador: app do motoboy. Tudo passa pela API da Central (/api/driver).
import { mountTabbar } from "/tabbar.js?v=1";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const brl = (n) => `R$ ${Number(n || 0).toFixed(2).replace(".", ",")}`;
const KEY = "uba-entregador";
const SOUND_KEY = "uba-entregador-som";
const GEO_KEY = "uba-entregador-local";
const APP_VERSION = "v15";
const CREDIT_MAX = 50; // troco máximo que pode virar crédito
const STAGE = { aguardando: "⏳ Aguardando pagamento do cliente", cliente_pagou: "✅ Cliente diz que pagou", nao_pagou: "⚠️ Cliente não pagou · voltando" };
const STATUS = { confirmado: "Confirmado", preparando: "Separando", saiu: "Em rota" };

let auth = load();
let data = { mine: [], available: [] };
let tab = "mine";
let histDays = 1;
let hist = null; // { days, orders, summary } do período escolhido
let histState = "idle"; // idle | loading | error
let tabbar = null;
let openId = null;
let known = null;
let stages = new Map();
let soundWanted = localStorage.getItem(SOUND_KEY) === "1";
let soundOff = localStorage.getItem(SOUND_KEY) === "0"; // desligado de propósito nas Configurações
let audio = null;
let timer = null;
let pixTimer = null;
let fastTimer = null;

function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } }
function toast(msg, bad = false) {
  const t = $("toast"); t.textContent = msg; t.classList.toggle("bad", bad); t.classList.remove("hidden");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 2800);
}

async function api(method, body, query = "") {
  const r = await fetch(`/api/driver${query}`, {
    method, cache: "no-store",
    headers: { "Content-Type": "application/json", ...(auth?.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = await r.json().catch(() => ({}));
  if (r.status === 401 && method !== "POST") { logout(out.error); throw new Error(out.error || "Entre de novo."); }
  if (!r.ok) throw new Error(out.error || "Sem conexão com a Central.");
  return out;
}

// ---------- login ----------
let pin = "";
function renderDots() {
  const n = Math.max(4, pin.length);
  $("dots").innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i < pin.length ? "on" : ""}"></i>`).join("");
  $("pinGo").disabled = pin.length < 4;
}
$("keypad").addEventListener("click", (e) => {
  const k = e.target.closest("[data-k]")?.dataset.k;
  if (!k) return;
  unlockAudio();
  $("loginErr").textContent = "";
  if (k === "del") pin = pin.slice(0, -1);
  else if (k === "ok") return login();
  else if (pin.length < 8) pin += k;
  renderDots();
});
document.addEventListener("keydown", (e) => {
  if ($("login").classList.contains("hidden")) return;
  if (/^\d$/.test(e.key) && pin.length < 8) { pin += e.key; renderDots(); }
  else if (e.key === "Backspace") { pin = pin.slice(0, -1); renderDots(); }
  else if (e.key === "Enter" && pin.length >= 4) login();
});

async function login() {
  $("pinGo").disabled = true;
  try {
    const out = await api("POST", { pin });
    auth = { token: out.token, driver: out.driver };
    localStorage.setItem(KEY, JSON.stringify(auth));
    pin = ""; renderDots();
    start();
  } catch (error) {
    $("loginErr").textContent = error.message;
    $("dots").classList.remove("shake"); void $("dots").offsetWidth; $("dots").classList.add("shake");
    pin = ""; renderDots();
  }
}

function logout(msg) {
  geoStop();
  localStorage.removeItem(KEY); auth = null; known = null; hist = null; histState = "idle"; tab = "mine"; tabbar?.refresh(true);
  clearInterval(timer); clearInterval(pixTimer); clearInterval(fastTimer); closeSheet(); closeCfg();
  ["home", "detail"].forEach((id) => $(id).classList.add("hidden"));
  $("login").classList.remove("hidden");
  $("loginErr").textContent = msg || "";
  renderDots();
}
function sair() {
  if (!confirm("Sair do app?")) return;
  // Some do mapa da Central na hora.
  api("PATCH", { action: "localDesligar" }).catch(() => {});
  logout();
}
$("logout").addEventListener("click", sair);

// ---------- som ----------
function unlockAudio() {
  try { audio = audio || new AudioContext(); audio.resume(); } catch { /* sem áudio */ }
}
function beep(notes = [784, 1047, 1319]) {
  if (!audio || soundOff) return;
  const t = audio.currentTime;
  notes.forEach((f, i) => {
    const o = audio.createOscillator(); const g = audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + i * 0.22); g.gain.exponentialRampToValueAtTime(0.5, t + i * 0.22 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2);
    o.connect(g).connect(audio.destination); o.start(t + i * 0.22); o.stop(t + i * 0.22 + 0.22);
  });
}
function syncSound() { $("soundBar").classList.toggle("hidden", Boolean(soundOff || (soundWanted && audio))); }
$("soundOn").addEventListener("click", () => {
  unlockAudio(); soundWanted = true; soundOff = false; localStorage.setItem(SOUND_KEY, "1"); beep(); syncSound();
});
document.addEventListener("pointerdown", () => { if (soundWanted && !audio) { unlockAudio(); syncSound(); } }, { once: true });

// ---------- lista ----------
async function start() {
  $("login").classList.add("hidden");
  $("home").classList.remove("hidden");
  $("meName").textContent = auth.driver?.name || "Entregador";
  syncSound();
  localStorage.removeItem(GEO_KEY); // versões antigas deixavam desligar
  geoStart();
  await refresh();
  clearInterval(timer);
  timer = setInterval(refresh, 15000);
  // Esperando o cliente pagar: confere mais rápido (a cada 4 s) enquanto o detalhe está aberto.
  clearInterval(fastTimer);
  fastTimer = setInterval(() => {
    const o = openId && find(openId);
    if (o && o.arrivedAt && ["aguardando", "cliente_pagou"].includes(o.payStage || "aguardando") && !document.hidden) refresh();
  }, 4000);
}

async function refresh() {
  try {
    data = await api("GET");
    const ids = new Set(data.mine.map((o) => o.id));
    // Cliente tocou em "Já paguei": apita e avisa (o entregador ainda precisa confirmar).
    const nowSaid = data.mine.filter((o) => o.payStage === "cliente_pagou" && stages.get(o.id) !== "cliente_pagou" && stages.has(o.id));
    stages = new Map(data.mine.map((o) => [o.id, o.payStage]));
    if (nowSaid.length) { beep([1047, 1319]); if (navigator.vibrate) navigator.vibrate([150, 80, 150]); toast(`#${nowSaid[0].id}: cliente diz que pagou ✅`); }
    if (known) {
      const fresh = data.mine.filter((o) => !known.has(o.id));
      if (fresh.length) {
        beep(); if (navigator.vibrate) navigator.vibrate([250, 120, 250]);
        toast(fresh.length === 1 ? `Nova entrega: #${fresh[0].id} · ${fresh[0].customer.bairro}` : `${fresh.length} entregas novas`);
      }
    }
    known = ids;
    $("meStat").textContent = `${data.deliveredToday} ${data.deliveredToday === 1 ? "entrega feita" : "entregas feitas"} hoje`;
    $("updated").textContent = `Atualizado às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · atualiza sozinho`;
    renderList();
    if (tab === "history") loadHistory(true);
    if (openId) {
      const o = find(openId);
      if (o) renderDetail(o); else closeDetail();
    }
  } catch (error) {
    if (auth) $("updated").textContent = `⚠️ ${error.message}`;
  }
}

// Entrega atual: a que o entregador aceitou e ainda não terminou (pedido devolvido por "não pagou" não conta).
function current() { return data.mine.find((o) => o.acceptedAt && o.payStage !== "nao_pagou") || null; }
const PAY_SHORT = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Cartão", pix_online: "Pix pago no app", credito: "Crédito do app" };
const payLabel = (o) => (o.collect.kind === "pago" ? "Já pago ✓" : PAY_SHORT[o.payment?.method] || "Pagamento na entrega");
function find(id) { return [...data.mine, ...data.available].find((o) => o.id === id); }
function itemsCount(o) { return o.items.reduce((s, i) => s + i.qty, 0); }

function setTab(t, days) {
  tab = t;
  if (days) histDays = days;
  tabbar?.close(); tabbar?.refresh();
  renderList(); window.scrollTo(0, 0);
  if (t === "history") loadHistory();
}

function setupTabbar() {
  if (tabbar) return;
  const histItem = (label, days) => ({ label, run: () => setTab("history", days), current: () => tab === "history" && histDays === days });
  tabbar = mountTabbar($("tabbarHost"), {
    active: () => tab,
    tabs: [
      { key: "mine", label: "Minhas", run: () => setTab("mine") },
      { key: "available", label: "Disponíveis", short: "Livres", run: () => setTab("available") },
      { key: "history", label: "Histórico", items: [histItem("Hoje", 1), histItem("Últimos 7 dias", 7), histItem("Últimos 30 dias", 30)] },
    ],
  });
}

function renderList() {
  setupTabbar();
  tabbar.badge("mine", data.mine.length ? String(data.mine.length) : "");
  tabbar.badge("available", data.available.length ? String(data.available.length) : "");
  tabbar.refresh();
  if (tab === "history") return renderHistory();
  const list = tab === "mine" ? data.mine : data.available;
  if (!list.length) {
    $("list").innerHTML = tab === "mine"
      ? `<div class="empty"><img src="/assets/img/mascote-curujuba.png" alt=""><b>Nenhuma entrega com você</b>Quando a Central mandar uma entrega, ela aparece aqui e o celular apita.${data.available.length ? `<br><br><button class="btn line" data-tab="available">Ver ${data.available.length} disponíve${data.available.length === 1 ? "l" : "is"}</button>` : ""}</div>`
      : `<div class="empty"><b>Nada disponível agora</b>Pedidos sendo separados sem entregador aparecem aqui.</div>`;
    return;
  }
  $("list").innerHTML = list.map((o) => card(o, tab === "available")).join("");
}

function card(o, available) {
  const c = o.customer;
  if (available) return availableCard(o);
  const cur = current();
  const isCur = cur?.id === o.id;
  const back = o.payStage === "nao_pagou";
  // Depois da primeira entrega do dia, os pedidos que esperam ficam vermelhos até serem aceitos.
  const queue = !isCur && !back && (Boolean(cur) || data.deliveredToday > 0);
  const cls = isCur ? " cur" : back || queue ? " queue" : "";
  const chip = isCur ? `<span class="st cur">Em andamento</span>` : back ? `<span class="st queue">Voltando à loja</span>` : queue ? `<span class="st queue">Na fila</span>` : `<span class="st">${STATUS[o.status] || o.status}</span>`;
  const btn = isCur || back ? "" : cur
    ? `<button class="btn accept" disabled>Termine o pedido #${cur.id} primeiro</button>`
    : `<button class="btn ok accept" data-accept="${o.id}">Aceitar pedido</button>`;
  return `<article class="job${cls}" data-open="${o.id}" role="button" tabindex="0" aria-label="Abrir pedido ${o.id}">
    <div class="top"><span class="id">#${o.id}</span>${chip}</div>
    <h3>${esc(c.bairro)}</h3>
    <div class="addr">${esc(c.street)}, ${esc(c.number)}${c.complement ? ` · ${esc(c.complement)}` : ""}</div>
    <div class="meta">${esc(String(c.name || "").trim().split(/\s+/)[0])} · ${itemsCount(o)} alfajor${itemsCount(o) === 1 ? "" : "es"} · <b>${brl(o.total)}</b></div>
    <div class="pm">${esc(payLabel(o))}</div>
    ${isCur && o.arrivedAt && o.payStage && o.payStage !== "confirmado" && o.collect.kind !== "pago" ? `<div class="stage-line ${o.payStage}">${STAGE[o.payStage]}</div>` : ""}
    ${isCur ? `<div class="cur-hint">Toque para abrir a entrega ›</div>` : ""}
    ${btn}
  </article>`;
}

function availableCard(o) {
  const c = o.customer;
  return `<article class="job" data-open="${o.id}" role="button" tabindex="0" aria-label="Abrir pedido ${o.id}">
    <div class="top"><span class="id">#${o.id}</span><span class="st ${o.status}">${STATUS[o.status] || o.status}</span></div>
    <h3>${esc(c.bairro)}</h3>
    <div class="addr">${esc(c.street)}, ${esc(c.number)}${c.complement ? ` · ${esc(c.complement)}` : ""}</div>
    <div class="meta">${esc(c.name)} · ${itemsCount(o)} alfajor${itemsCount(o) === 1 ? "" : "es"} · ${brl(o.total)}</div>
    <div class="collect ${o.collect.kind === "pago" ? "pago" : ""}">${esc(o.collect.text)}</div>
    <button class="btn take" data-take="${o.id}">Pegar esta entrega</button>
  </article>`;
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tab]");
  if (t) { setTab(t.dataset.tab); return; }
  const ho = e.target.closest("[data-hopen]");
  if (ho) { openHist(Number(ho.dataset.hopen)); return; }
  const acc = e.target.closest("[data-accept]");
  if (acc) { e.stopPropagation(); return aceitar(Number(acc.dataset.accept), acc); }
  const take = e.target.closest("[data-take]");
  if (take) { e.stopPropagation(); return pegar(Number(take.dataset.take), take); }
  const open = e.target.closest("[data-open]");
  if (open) { openDetail(Number(open.dataset.open)); return; }
});
document.addEventListener("keydown", (e) => {
  const open = e.target.closest?.("[data-open]");
  if (open && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openDetail(Number(open.dataset.open)); }
  const ho = e.target.closest?.("[data-hopen]");
  if (ho && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openHist(Number(ho.dataset.hopen)); }
});

async function pegar(id, btn) {
  btn.disabled = true; btn.textContent = "Pegando…";
  try {
    await api("PATCH", { id, action: "pegar" });
    toast(`#${id} é seu 🏍️`);
    tab = "mine"; tabbar?.refresh(); await refresh(); openDetail(id);
  } catch (error) { toast(error.message, true); refresh(); }
}

async function aceitar(id, btn, thenOpen = true) {
  if (btn) { btn.disabled = true; btn.textContent = "Aceitando…"; }
  try {
    await api("PATCH", { id, action: "aceitar" });
    toast(`#${id} aceito. Boa entrega! 🏍️`);
    await refresh();
    if (thenOpen && !openId) openDetail(id);
  } catch (error) { toast(error.message, true); refresh(); }
}

// ---------- detalhe ----------
function openDetail(id) {
  openId = id;
  const o = find(id);
  if (!o) return;
  $("home").classList.add("hidden");
  $("detail").classList.remove("hidden");
  renderDetail(o);
  window.scrollTo(0, 0);
}
function closeDetail() {
  openId = null; closeSheet();
  $("detail").classList.add("hidden");
  $("home").classList.remove("hidden");
  renderList();
}

// Resultado da conferência automática entre o GPS e o endereço digitado.
function geoInfo(c) {
  const l = c.location;
  if (!l) return { ok: false, text: "Sem localização fixa: confirme o local no WhatsApp" };
  const k = l.check || {};
  const onde = [k.gpsStreet, k.gpsBairro].filter(Boolean).join(", ");
  if (k.status === "confere") return { ok: true, text: "GPS confere com o endereço" };
  if (k.status === "bairro_confere") return { ok: true, text: `GPS no mesmo bairro${k.gpsBairro ? ` (${k.gpsBairro})` : ""}` };
  if (k.status === "rua_diferente") return { ok: false, text: `GPS em outra rua${onde ? `: ${onde}` : ""}. Confirme com o cliente` };
  if (k.status === "diferente") return { ok: false, text: `GPS em outro lugar${onde ? `: ${onde}` : ""}${k.gpsCity && !onde.includes(k.gpsCity) ? ` (${k.gpsCity})` : ""}. Confirme com o cliente` };
  return { ok: true, text: "GPS marcado (não deu para conferir a rua)" };
}

function links(o) {
  const c = o.customer;
  const phone = c.phone.length <= 11 ? `55${c.phone}` : c.phone;
  return {
    maps: c.location && Number.isFinite(c.location.lat) ? `https://www.google.com/maps/dir/?api=1&destination=${c.location.lat},${c.location.lng}&travelmode=driving` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.street}, ${c.number}, ${c.bairro}, Limoeiro do Norte - CE`)}`,
    wa: `https://wa.me/${phone}?text=${encodeURIComponent(`Oi ${c.name.split(" ")[0]}! Aqui é ${auth.driver?.name || "o entregador"} da UBA Doces, estou a caminho com o seu pedido #${o.id} 🛵`)}`,
    tel: `tel:+${phone}`,
  };
}

function renderDetail(o) {
  const c = o.customer;
  const mine = o.driverId === auth.driver?.id;
  const l = links(o);
  const cur = current();
  const accepted = Boolean(o.acceptedAt) && o.payStage !== "nao_pagou";
  const pending = mine && !accepted && o.payStage !== "nao_pagou"; // na minha lista, ainda sem aceitar
  $("detail").innerHTML = `
    <header class="dhdr"><button class="back" id="back" aria-label="Voltar">←</button><b>Pedido #${o.id}</b>${accepted ? `<span class="st cur">Em andamento</span>` : pending && cur ? `<span class="st queue">Na fila</span>` : `<span class="st ${o.status}">${STATUS[o.status] || o.status}</span>`}</header>
    <div class="dbody">
      <div class="box">
        <h2>${esc(c.bairro)}</h2>
        <div class="addr">${esc(c.street)}, ${esc(c.number)}${c.complement ? `<br>${esc(c.complement)}` : ""}${(() => { const g = geoInfo(c); return `<br><b style="color:${g.ok === false ? "#b86a00" : g.ok ? "#14a06a" : "#6f6787"}">${g.ok === false ? "⚠️" : "📍"} ${esc(g.text)}</b>`; })()}</div>
        ${c.reference ? `<div class="ref">📍 ${esc(c.reference)}</div>` : ""}
        <div class="ref">👤 ${esc(c.name)}</div>
      </div>
      <div class="quick">
        <a href="${l.maps}" target="_blank" rel="noopener"><span>${c.location ? "📍" : "🗺️"}</span>${c.location ? "Ir no GPS" : "Mapa"}</a>
        <a class="wa" href="${l.wa}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
        <a href="${l.tel}"><span>📞</span>Ligar</a>
      </div>
      ${!mine || o.arrivedAt ? `<div class="collect ${o.collect.kind === "pago" ? "pago" : ""}" style="margin:0;font-size:17px">${esc(o.collect.text)}</div>` : ""}
      <div class="box">
        <p class="label">Levar</p>
        <ul class="items">${o.items.map((i) => `<li><b>${i.qty}x</b>${esc(i.name)}</li>`).join("")}</ul>
        ${o.notes ? `<div class="note">📝 ${esc(o.notes)}</div>` : ""}
        ${o.promo ? `<div class="promo-tag">🎁 ${esc(o.promo)}</div>` : ""}
        ${o.creditUsed ? `<div class="promo-tag">💰 Crédito do troco usado: −${brl(o.creditUsed)}</div>` : ""}
        <div class="sum"><span>Total do pedido</span><b>${brl(o.total)}</b></div>
      </div>
      ${!mine ? `<button class="btn" data-take="${o.id}">Pegar esta entrega</button>` : pending ? pendingBlock(o, cur) : actions(o)}
    </div>`;
  $("back").onclick = closeDetail;
  if ($("accept")) $("accept").onclick = () => aceitar(o.id, $("accept"), false);
  if ($("go")) $("go").onclick = () => saiu(o.id);
  if ($("arrive")) $("arrive").onclick = () => cheguei(o.id);
  if ($("received")) $("received").onclick = () => openCollect(o);
  if ($("deliver")) $("deliver").onclick = () => entregar(o);
  if ($("notPaid")) $("notPaid").onclick = () => openNotPaid(o);
}

// Pedido da minha lista que ainda não foi aceito: só informação e o botão de aceitar.
function pendingBlock(o, cur) {
  if (cur) return `<div class="stage bad"><b>Na fila</b><span>Você está com o pedido #${cur.id} em andamento. Termine ele primeiro para aceitar este.</span></div>
    <button class="btn accept" disabled>Termine o pedido #${cur.id} primeiro</button>`;
  return `<button class="btn ok accept" id="accept">Aceitar pedido</button>`;
}

// Botões e avisos do detalhe, conforme a etapa do pagamento na chegada.
function actions(o) {
  if (o.status !== "saiu") return `<button class="btn" id="go">🏍️ Saí para entrega</button>`;
  const paid = o.collect.kind === "pago";
  const stage = o.arrivedAt ? (o.payStage || "aguardando") : null;
  if (!stage) return `<button class="btn ok" id="arrive">📍 Cheguei no local</button>`;
  if (paid || stage === "confirmado") {
    return `<div class="stage ok"><b>✅ ${paid ? "Pedido já pago" : "Pagamento confirmado"}</b><span>Entregue o pedido ao cliente.</span></div>
      <button class="btn ok" id="deliver">Entregar pedido ✓</button>`;
  }
  if (stage === "nao_pagou") {
    return `<div class="stage bad"><b>⚠️ Cliente não pagou</b><span>O pedido está voltando para a loja. A Central já foi avisada e vai decidir o que fazer.</span></div>
      <button class="btn line" id="received">O cliente pagou afinal · Recebi o pagamento</button>`;
  }
  const said = stage === "cliente_pagou";
  return `<div class="stage ${said ? "ok" : "wait"}" id="stage"><b>${said ? "✅ Cliente diz que pagou" : "⏳ Aguardando pagamento do cliente"}</b>
      <span>${said ? `Confira ${esc(o.collect.text.replace(/^Cobrar /, ""))} e confirme abaixo.` : "O cliente já vê o aviso para pagar no app. Esta tela atualiza sozinha."}</span></div>
    <button class="btn ok" id="received">Recebi o pagamento</button>
    <button class="btn danger" id="notPaid">Cliente não pagou</button>`;
}

async function cheguei(id) {
  $("arrive").disabled = true;
  try {
    await api("PATCH", { id, action: "cheguei" });
    toast("Chegada avisada. O cliente já vê o pagamento 📍"); await refresh();
  } catch (error) { toast(error.message, true); $("arrive").disabled = false; }
}

async function entregar(o) {
  $("deliver").disabled = true;
  try {
    await api("PATCH", { id: o.id, action: "entregue" });
    beep([1319, 1568]); toast(`#${o.id} entregue ✓ Valeu!`);
    openId = null; await refresh(); closeDetail(); showDone(o);
  } catch (error) { toast(error.message, true); $("deliver").disabled = false; refresh(); }
}

// "Cliente não pagou": pede confirmação na própria tela (nada de confirm() do navegador).
function openNotPaid(o) {
  $("sheet").classList.remove("hidden");
  $("sheetIn").innerHTML = `<h3 id="sheetTitle">Cliente não pagou?</h3>
    <p class="hint">O pedido #${o.id} <b>não será entregue</b>: ele volta para a loja e a Central recebe um alerta vermelho. Só confirme se o cliente realmente não pagou.</p>
    <button class="btn danger solid" id="np-yes">Sim, o cliente não pagou</button><button class="link" id="cancel">Voltar</button>`;
  $("cancel").onclick = closeSheet;
  $("np-yes").onclick = async () => {
    $("np-yes").disabled = true; $("np-yes").textContent = "Avisando a Central…";
    try {
      await api("PATCH", { id: o.id, action: "naoPagou" });
      closeSheet(); toast("Central avisada. Volte com o pedido para a loja."); await refresh();
    } catch (error) { toast(error.message, true); $("np-yes").disabled = false; $("np-yes").textContent = "Tentar de novo"; }
  };
}

async function saiu(id) {
  $("go").disabled = true;
  try {
    await api("PATCH", { id, action: "saiu" });
    toast("Boa entrega! 🏍️"); await refresh();
  } catch (error) { toast(error.message, true); $("go").disabled = false; }
}

// ---------- histórico ----------
const METHOD = { dinheiro: "Dinheiro", pix: "Pix", pix_qr: "Pix (QR do app)", pix_online: "Pix pago no app", cartao: "Cartão", credito: "Crédito do app" };
const hTime = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
function dayLabel(iso) {
  const d = new Date(iso); const now = new Date(); const y = new Date(now); y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(now)) return "Hoje";
  if (dayKey(d) === dayKey(y)) return "Ontem";
  const t = d.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" }).replace(/\.(?=,|$)/g, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const PERIOD = { 1: "Hoje", 7: "Últimos 7 dias", 30: "Últimos 30 dias" };
const hStatus = (h) => (h.status === "entregue" ? { cls: "entregue", text: "Entregue" } : h.notPaid ? { cls: "nao_pagou", text: "Não pagou" } : { cls: "cancelado", text: "Cancelado" });
function payLine(h) {
  if (h.status !== "entregue") return h.notPaid ? "Cliente não pagou: o pedido voltou para a loja." : "Pedido cancelado: nada foi cobrado.";
  if (h.method === "dinheiro") return `Dinheiro · recebeu ${brl(h.received ?? h.total)}`;
  return METHOD[h.method] || "Pagamento";
}
function payExtra(h) {
  if (h.status !== "entregue" || h.method !== "dinheiro" || !(h.change > 0)) return "";
  const back = Math.round((h.change - h.changeCredit) * 100) / 100;
  return [back > 0.004 ? `troco devolvido ${brl(back)}` : "", h.changeCredit > 0 ? `${brl(h.changeCredit)} de troco ficou de crédito no app` : ""].filter(Boolean).join(" · ");
}

async function loadHistory(silent = false) {
  const days = histDays;
  if (!silent || !hist || hist.days !== days) { histState = "loading"; if (tab === "history" && !silent) renderHistory(); }
  try {
    const out = await api("GET", null, `?history=${days}`);
    if (days !== histDays) return; // trocou de período no meio
    hist = out; histState = "idle";
  } catch (error) { if (days !== histDays) return; histState = "error"; hist = hist?.days === days ? hist : null; }
  if (tab === "history" && !openId) renderHistory();
}

function renderHistory() {
  const box = $("list");
  if (!hist || hist.days !== histDays) {
    box.innerHTML = histState === "error"
      ? `<div class="empty hist"><b>Não consegui carregar o histórico</b>Confira a internet e tente de novo.<br><br><button class="btn line" data-hretry>Tentar de novo</button></div>`
      : `<div class="empty hist muted">Carregando o histórico…</div>`;
    return;
  }
  const s = hist.summary; const o = hist.orders;
  const sum = `<section class="hsum" aria-label="Resumo">
    <div class="hsum-h"><b>${PERIOD[histDays]}</b></div>
    <div class="hsum-n">${s.count}<small>${s.count === 1 ? "entrega feita" : "entregas feitas"}</small></div>
    <div class="hsum-g"><div><span>Dinheiro</span><b>${brl(s.cash)}</b></div><div><span>Pix</span><b>${brl(s.pix)}</b></div><div><span>Cartão</span><b>${brl(s.card)}</b></div></div>
    <div class="hsum-fee"><span>Taxas de entrega</span><b>${brl(s.fees)}</b></div>
    ${s.credit > 0 || s.online > 0 || s.cancelled > 0 ? `<p class="hsum-note">${[s.credit > 0 ? `O dinheiro inclui ${brl(s.credit)} de troco que ficou de crédito no app do cliente.` : "", s.online > 0 ? `${brl(s.online)} foram pagos direto no app (não passam pela sua mão).` : "", s.cancelled > 0 ? `${s.cancelled} ${s.cancelled === 1 ? "pedido cancelado/não pago fora" : "pedidos cancelados/não pagos fora"} da conta.` : ""].filter(Boolean).join(" ")}</p>` : ""}
  </section>`;
  if (!o.length) { box.innerHTML = `${sum}<div class="empty hist"><b>Nenhuma entrega ${histDays === 1 ? "hoje" : "nesse período"}</b>Quando você finalizar uma entrega, ela aparece aqui.</div>`; return; }
  let html = sum; let last = "";
  const perDay = new Map(); o.forEach((h) => { const k = dayLabel(h.at); perDay.set(k, (perDay.get(k) || 0) + (h.status === "entregue" ? 1 : 0)); });
  for (const h of o) {
    const k = dayLabel(h.at);
    if (k !== last) { html += `<div class="hday"><span>${esc(k)}</span><em>${perDay.get(k)} ${perDay.get(k) === 1 ? "entrega" : "entregas"}</em></div>`; last = k; }
    html += histCard(h);
  }
  box.innerHTML = html;
}

function histCard(h) {
  const st = hStatus(h); const extra = payExtra(h);
  return `<article class="job hjob ${h.status === "entregue" ? "" : "off"}" data-hopen="${h.id}" role="button" tabindex="0" aria-label="Abrir pedido ${h.id}">
    <div class="top"><span class="id">#${h.id} · <span class="t">${hTime(h.at)}</span></span><span class="st ${st.cls}">${st.text}</span></div>
    <h3>${esc(h.bairro)}</h3>
    <div class="addr">${esc(h.street)}${h.number ? `, ${esc(h.number)}` : ""}</div>
    <div class="meta">${esc(h.firstName)} · ${h.qty} alfajor${h.qty === 1 ? "" : "es"} · ${brl(h.total)}</div>
    <div class="hpay">${esc(payLine(h))}${extra ? `<small>${esc(extra)}</small>` : ""}</div>
    ${h.status === "entregue" ? `<div class="hfee">Taxa de entrega: <b>${brl(h.fee)}</b></div>` : ""}
  </article>`;
}

function openHist(id) {
  const h = hist?.orders.find((x) => x.id === id); if (!h) return;
  const st = hStatus(h); const extra = payExtra(h);
  $("home").classList.add("hidden"); $("detail").classList.remove("hidden");
  const rows = [
    ["Pedido", `#${h.id}`], [h.status === "entregue" ? "Entregue às" : "Encerrado às", `${esc(dayLabel(h.at))}, ${hTime(h.at)}`],
    ["Cliente", esc(h.firstName)], ["Itens", `${h.qty} alfajor${h.qty === 1 ? "" : "es"}`], ["Total do pedido", brl(h.total)],
    ...(h.status === "entregue" ? [["Taxa de entrega", brl(h.fee)], ["Pagamento", esc(METHOD[h.method] || "—")],
      ...(h.method === "dinheiro" ? [["Você recebeu", brl(h.received ?? h.total)]] : []),
      ...(h.method === "dinheiro" && h.change > 0 ? [["Troco", brl(h.change)]] : []),
      ...(h.changeCredit > 0 ? [["Troco como crédito", brl(h.changeCredit)]] : [])] : []),
  ];
  $("detail").innerHTML = `
    <header class="dhdr"><button class="back" id="back" aria-label="Voltar">←</button><b>Pedido #${h.id}</b><span class="st ${st.cls}">${st.text}</span></header>
    <div class="dbody">
      <div class="box"><h2>${esc(h.bairro)}</h2><div class="addr">${esc(h.street)}${h.number ? `, ${esc(h.number)}` : ""}</div></div>
      <div class="collect ${h.status === "entregue" ? "pago" : ""}" style="margin:0;font-size:16px">${esc(payLine(h))}${extra ? `<br><small style="font-weight:600">${esc(extra)}</small>` : ""}</div>
      <div class="box"><p class="label">Resumo</p>
        ${rows.map(([k, v]) => `<div class="sum hrow"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
      <p class="muted" style="text-align:center;font-size:12.5px;margin:0">Só para consulta.</p>
    </div>`;
  $("back").onclick = closeDetail;
  window.scrollTo(0, 0);
}

// Depois de entregar: confirmação e atalho para o histórico.
function showDone(o) {
  $("sheet").classList.remove("hidden");
  $("sheetIn").innerHTML = `<div class="done-ico" aria-hidden="true">✓</div>
    <h3 id="sheetTitle" style="text-align:center">Entrega concluída!</h3>
    <p class="done-sum">Pedido <b>#${o.id}</b> · ${esc(o.customer.bairro)}<br>Total <b>${brl(o.total)}</b> · taxa de entrega <b>${brl(o.fee)}</b></p>
    <button class="btn" id="toHist">Ver no Histórico</button><button class="link" id="doneBack">Continuar</button>`;
  $("toHist").onclick = () => { closeSheet(); setTab("history", 1); };
  $("doneBack").onclick = closeSheet;
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-hretry]")) loadHistory(); });

// ---------- cobrar e finalizar ----------
function closeSheet() { clearInterval(pixTimer); $("sheet").classList.add("hidden"); }
$("sheet").addEventListener("dblclick", (e) => { if (e.target === $("sheet")) closeSheet(); }); // fora: só dois cliques

function openCollect(o) {
  $("sheet").classList.remove("hidden");
  const kind = o.collect.kind;
  if (kind === "pago") return renderPaid(o, "Já pago no Pix pelo site.");
  if (kind === "pix" || kind === "pix_pendente") return renderPix(o);
  return renderCash(o, kind === "cartao" ? "cartao" : "dinheiro");
}

function renderPaid(o, line) {
  clearInterval(pixTimer);
  $("sheetIn").innerHTML = `<h3 id="sheetTitle">Pedido #${o.id}</h3>
    <div class="paid-banner">PIX PAGO ✓</div><p class="hint">${esc(line)}</p>
    <button class="btn ok" id="done">Entregue ✓</button><button class="link" id="cancel">Voltar</button>`;
  $("done").onclick = () => finish(o, null);
  $("cancel").onclick = closeSheet;
}

function otherMethods(current) {
  return `<p class="other">Pagou de outro jeito?</p><div class="methods" role="group" aria-label="Como o cliente pagou">
    ${[["pix", "Pix"], ["dinheiro", "Dinheiro"], ["cartao", "Cartão"]].map(([k, l]) => `<button data-m="${k}" class="${k === current ? "on" : ""}">${l}</button>`).join("")}
  </div>`;
}
function bindMethods(o) {
  $("sheetIn").querySelectorAll("[data-m]").forEach((b) => {
    b.onclick = () => (b.dataset.m === "pix" ? renderPix(o, true) : renderCash(o, b.dataset.m));
  });
}

async function renderPix(o, switched = false) {
  clearInterval(pixTimer);
  const head = `<h3 id="sheetTitle">Receber no Pix</h3><div class="big-amount">${brl(o.total)}</div>`;
  let pix = o.pix;
  if (!pix && data.pixOnline) {
    $("sheetIn").innerHTML = `${head}<p class="hint">Gerando QR Code…</p>`;
    try { pix = (await api("PATCH", { id: o.id, action: "gerarPix" })).order.pix; } catch (error) { toast(error.message, true); }
  }
  if (pix?.status === "pago") return renderPaid(o, "O Pix já caiu na conta da UBA.");
  if (pix?.image) {
    $("sheetIn").innerHTML = `${head}
      <img class="qr" src="data:image/png;base64,${pix.image}" alt="QR Code Pix do pedido">
      <p class="hint" id="pixState">Mostre o QR para o cliente. Assim que cair, aparece aqui sozinho.</p>
      <button class="btn line" id="check">Conferir agora</button>
      <button class="btn line" id="done">Recebi direto na chave Pix · confirmar</button>
      ${otherMethods("pix")}
      <button class="link" id="cancel">Voltar</button>`;
    bindMethods(o);
    $("cancel").onclick = closeSheet;
    $("done").onclick = () => finish(o, { method: "pix", amount: o.total });
    const check = async (manual) => {
      try {
        const { order } = await api("PATCH", { id: o.id, action: "verificarPix" });
        if (order.pix?.status === "pago") { beep([1047, 1319, 1568]); renderPaid(order, "O Pix caiu na conta da UBA."); }
        else if (manual) toast("Ainda não caiu. Espere uns segundos.", true);
      } catch (error) { if (manual) toast(error.message, true); }
    };
    $("check").onclick = () => check(true);
    pixTimer = setInterval(() => check(false), 4000);
    return;
  }
  // Sem Pix automático: chave da loja e confirmação na mão.
  $("sheetIn").innerHTML = `${head}
    <p class="hint">Peça para o cliente fazer o Pix para a UBA${/^000201/.test(data.storePixKey || "") ? ". O código aparece no celular dele agora." : data.storePixKey ? `:<br><b style="font-size:18px;color:var(--text)">${esc(data.storePixKey)}</b>` : "."}<br>Confira o comprovante antes de confirmar.</p>
    ${data.storePixKey ? `<button class="btn line" id="copy">Copiar Pix da loja</button>` : ""}
    <button class="btn ok" id="done">Cliente pagou no Pix · Confirmar ✓</button>
    ${switched ? "" : otherMethods("pix")}
    <button class="link" id="cancel">Voltar</button>`;
  if (!switched) bindMethods(o);
  if ($("copy")) $("copy").onclick = async () => { try { await navigator.clipboard.writeText(data.storePixKey); toast("Pix copiado"); } catch { toast(data.storePixKey); } };
  $("done").onclick = () => finish(o, { method: "pix", amount: o.total });
  $("cancel").onclick = closeSheet;
}

function renderCash(o, method) {
  clearInterval(pixTimer);
  const p = o.payment || {};
  const changeFor = method === "dinheiro" && p.method === "dinheiro" && p.changeFor ? p.changeFor : o.total;
  const pixChange = method === "dinheiro" && p.method === "dinheiro" && p.changeVia === "pix" && p.change;
  $("sheetIn").innerHTML = method === "cartao"
    ? `<h3 id="sheetTitle">Receber no cartão</h3><div class="big-amount">${brl(o.total)}</div>
      <p class="hint">Passe ${brl(o.total)} na maquininha e espere aprovar.</p>
      <button class="btn ok" id="done">Cartão aprovado · Confirmar ✓</button>
      ${otherMethods("cartao")}<button class="link" id="cancel">Voltar</button>`
    : `<h3 id="sheetTitle">Receber em dinheiro</h3><div class="big-amount">${brl(o.total)}</div>
      <div class="field"><label for="got">Quanto o cliente te deu?</label>
        <div class="money"><span>R$</span><input id="got" inputmode="decimal" value="${String(changeFor.toFixed(2)).replace(".", ",")}"></div></div>
      <p class="change" id="change"></p>
      ${pixChange ? `<p class="hint">O cliente pediu o troco no Pix (${esc(p.changeKey)}). Avise a Central para mandar.</p>` : `
      <div class="troco" id="troco" hidden>
        <div class="tr-h"><span>Troco</span><b id="trAmt">R$ 0,00</b></div>
        ${p.changeVia === "credito" ? `<p class="tr-pick">💰 No pedido o cliente escolheu deixar o troco de crédito no app.</p>` : ""}
        <div class="tr-opts" role="group" aria-label="O que fazer com o troco">
          <button type="button" data-tm="dinheiro">Entreguei o troco</button>
          <button type="button" data-tm="credito">Cliente deixou de crédito no app</button>
        </div>
        <div class="field" id="crField" hidden><label for="cr">Valor que fica de crédito</label>
          <div class="money"><span>R$</span><input id="cr" inputmode="decimal"></div></div>
        <p class="hint" id="trHint"></p>
      </div>`}
      <button class="btn ok" id="done">Recebi · Confirmar pagamento ✓</button>
      ${otherMethods("dinheiro")}<button class="link" id="cancel">Voltar</button>`;
  bindMethods(o);
  $("cancel").onclick = closeSheet;
  const got = $("got");
  const value = () => Number(String(got?.value || "").replace(/\./g, "").replace(",", ".")) || 0;
  // Troco: devolvido em dinheiro ou deixado de crédito no app (o servidor guarda no WhatsApp do cliente).
  let trMode = p.changeVia === "credito" ? "credito" : "dinheiro";
  let crEdited = false;
  const num = (el) => Number(String(el?.value || "").replace(/\./g, "").replace(",", ".")) || 0;
  const money2 = (n) => String(n.toFixed(2)).replace(".", ",");
  let creditOut = 0;
  const sync = () => {
    if (!got) return;
    const v = value();
    const change = Math.round((v - o.total) * 100) / 100;
    $("change").textContent = v < o.total ? `Faltam ${brl(o.total - v)}` : v > o.total ? `Troco: ${brl(change)}${pixChange ? " (no Pix)" : ""}` : "Valor certinho, sem troco";
    $("change").style.color = v < o.total ? "var(--bad)" : "var(--warn)";
    let ok = v >= o.total;
    creditOut = 0;
    const box = $("troco");
    if (box) {
      const max = Math.min(CREDIT_MAX, change);
      box.hidden = change <= 0;
      $("trAmt").textContent = brl(change);
      box.querySelectorAll("[data-tm]").forEach((b) => b.classList.toggle("on", b.dataset.tm === trMode));
      $("crField").hidden = trMode !== "credito";
      if (change > 0 && trMode === "credito") {
        if (!crEdited) $("cr").value = money2(max);
        const c = Math.round(num($("cr")) * 100) / 100;
        const bad = c <= 0 || c > max + 0.001;
        $("trHint").textContent = bad ? `Coloque um valor de R$ 0,01 até ${brl(max)}.` : `${brl(c)} vai para o crédito do cliente${change - c > 0.004 ? ` · devolva ${brl(change - c)} em dinheiro` : ""}.`;
        $("trHint").style.color = bad ? "var(--bad)" : "var(--ok)";
        if (bad) ok = false; else creditOut = c;
      } else {
        $("trHint").textContent = change > 0 ? `Entregue ${brl(change)} de troco ao cliente.` : "";
        $("trHint").style.color = "";
      }
      $("done").textContent = creditOut > 0 ? `Recebi · ${brl(creditOut)} de crédito · Confirmar ✓` : "Recebi · Confirmar pagamento ✓";
    }
    $("done").disabled = !ok;
  };
  if (got) {
    got.oninput = sync;
    $("sheetIn").querySelectorAll("[data-tm]").forEach((b) => { b.onclick = () => { trMode = b.dataset.tm; sync(); }; });
    if ($("cr")) $("cr").oninput = () => { crEdited = true; sync(); };
    sync();
  }
  $("done").onclick = () => finish(o, { method, amount: method === "cartao" ? o.total : value() }, creditOut);
}

// Confirma o pagamento (pedido a cobrar) ou entrega direto (pedido já pago).
async function finish(o, collected, changeCredit = 0) {
  const btn = $("done");
  const paid = o.collect.kind === "pago";
  btn.disabled = true; btn.textContent = paid ? "Finalizando…" : "Confirmando…";
  try {
    await api("PATCH", { id: o.id, action: paid ? "entregue" : "recebi", collected, ...(changeCredit > 0 ? { changeCredit } : {}) });
    closeSheet();
    beep([1319, 1568]);
    if (paid) {
      toast(`#${o.id} entregue ✓ Valeu!`); openId = null; await refresh(); closeDetail(); showDone(o); return;
    }
    toast(changeCredit > 0 ? `Pagamento confirmado ✓ ${brl(changeCredit)} ficou de crédito do cliente 💰` : "Pagamento confirmado ✓ Agora entregue o pedido");
    await refresh();
  } catch (error) {
    toast(error.message, true); btn.disabled = false; btn.textContent = "Tentar de novo";
  }
}

// ---------- localização ao vivo (para o mapa da Central) ----------
const GEO_EVERY = 20000;  // manda a cada ~20 s
const GEO_MOVE_M = 60;    // ou antes, se andou bastante
let geoWatch = null;
let geoTimer = null;
let geoLast = null;
let geoSent = null;
let geoSending = false;

function distM(a, b) {
  const R = 6371000; const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad; const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function geoShow(state) {
  const el = $("geoBar");
  el.className = `geo ${state}`;
  if (state === "on") el.innerHTML = `<i></i><span>Sua localização está ligada para a Central</span>`;
  else if (state === "off") el.innerHTML = `<i></i><span>Localização desligada: a Central não vê você no mapa. Ligue em Configurações.</span>`;
  else if (state === "asking") el.innerHTML = `<i></i><span>Ligando a sua localização…</span>`;
  else if (state === "weak") el.innerHTML = `<i></i><span>Procurando o sinal do GPS… Confira se a localização do celular está ligada.</span>`;
  else if (state === "unsupported") el.innerHTML = `<i></i><span>Este celular não consegue mandar a localização pelo app.</span>`;
  else if (state === "denied") {
    el.innerHTML = `<i></i><span><b>Localização bloqueada:</b> a Central não vê onde você está.
      <small>${IS_IOS
        ? "No iPhone: Ajustes › Privacidade e Segurança › Serviços de Localização (ligado) › Safari ou UBA Entregador › “Durante o Uso” e “Localização Exata”."
        : "No Android: toque no cadeado ao lado do endereço (ou segure o ícone do app › Informações) › Permissões › Localização › Permitir."}</small></span>
      <button type="button" id="geoRetry">Tentar de novo</button>`;
    $("geoRetry").onclick = () => { geoStop(); geoStart(); };
  }
}

// Localização é obrigatória (decisão do CHICABA): não existe desligar.
const geoWanted = () => true;
const GEO_HELP = IS_IOS
  ? "No iPhone: Ajustes › Privacidade e Segurança › Serviços de Localização (ligado) › Safari ou UBA Entregador › “Durante o Uso” e “Localização Exata”. Depois toque em Tentar de novo."
  : "No Android: toque no cadeado ao lado do endereço (ou segure o ícone do app › Informações) › Permissões › Localização › Permitir. Depois toque em Tentar de novo.";
function geoGate(state) {
  const g = $("geoGate"); if (!g) return;
  if (state === "ok") { g.classList.add("hidden"); return; }
  g.classList.remove("hidden");
  const help = $("geoGateHelp");
  if (state === "denied") {
    $("geoGateTxt").textContent = "A localização está bloqueada no celular. A Central precisa ver onde você está para saber se o pedido foi entregue.";
    help.textContent = GEO_HELP; help.classList.remove("hidden");
    $("geoGateBtn").textContent = "Tentar de novo";
  } else if (state === "unsupported") {
    $("geoGateTxt").textContent = "Este celular/navegador não manda a localização. Abra o app no Chrome (Android) ou no Safari (iPhone).";
    help.classList.add("hidden"); $("geoGateBtn").textContent = "Tentar de novo";
  } else if (state === "asking") {
    $("geoGateTxt").textContent = "Toque em Permitir quando o celular perguntar. Procurando o sinal do GPS…";
    help.classList.add("hidden"); $("geoGateBtn").textContent = "Permitir localização";
  } else {
    $("geoGateTxt").textContent = "A Central precisa saber onde você está para acompanhar as entregas. Sem a localização, o app não funciona.";
    help.classList.add("hidden"); $("geoGateBtn").textContent = "Permitir localização";
  }
}
$("geoGateBtn").addEventListener("click", () => { geoStop(); geoStart(); });
function geoStart() {
  if (geoWatch !== null) return;
  if (!("geolocation" in navigator)) { geoShow("unsupported"); geoGate("unsupported"); return; }
  geoShow("asking"); if (!geoLast) geoGate("asking");
  geoWatch = navigator.geolocation.watchPosition((p) => {
    geoLast = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
    geoGate("ok");
    geoSend(false);
  }, (err) => {
    if (err.code === 1) { geoStop(); geoShow("denied"); geoGate("denied"); syncCfg(); }
    else if (!geoLast) geoShow("weak");
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  clearInterval(geoTimer);
  geoTimer = setInterval(() => geoSend(false), GEO_EVERY);
}

function geoStop() {
  if (geoWatch !== null && "geolocation" in navigator) navigator.geolocation.clearWatch(geoWatch);
  geoWatch = null; clearInterval(geoTimer); geoTimer = null;
  geoLast = null; geoSent = null;
}

async function geoSend(force) {
  if (!geoLast || !auth?.token || geoSending) return;
  const now = Date.now();
  if (!force && geoSent) {
    const wait = now - geoSent.t;
    const moved = distM(geoSent, geoLast) >= GEO_MOVE_M;
    if (wait < GEO_EVERY - 2000 && !(moved && wait >= 5000)) return;
  }
  geoSending = true;
  const pos = geoLast;
  try {
    await api("PATCH", { action: "local", lat: pos.lat, lng: pos.lng, acc: pos.acc });
    geoSent = { ...pos, t: now };
    geoShow("on"); syncCfg();
  } catch { /* tenta de novo no próximo */ } finally { geoSending = false; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && auth?.token) geoSend(true); });


// ---------- configurações ----------
// Nada de aviso automático para instalar: o convite só existe aqui dentro (pedido do CHICABA).
let installEvt = null;
const UA = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const iosSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|WhatsApp|Line\//i.test(UA);
const installed = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; syncCfg(); });
window.addEventListener("appinstalled", () => { installEvt = null; syncCfg(); });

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
  // posição do alvo dentro da "câmera" (sem contar o zoom), para o dedo parar no lugar certo
  let x = el.offsetWidth / 2, y = el.offsetHeight / 2, n = el;
  while (n && n !== mgCam) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  return { x, y };
}
// Animação desenhada do passo a passo no iPhone, em loop. A lista embaixo acende o passo que está passando.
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
    mgCam.style.transformOrigin = `${(p.x / W) * 100}% ${(p.y / H) * 100}%`;
    mgCam.style.transform = `scale(${st.zoom})`;
    mgFinger.style.transition = "none"; mgFinger.style.opacity = "0";
    mgFinger.style.transform = `translate(${W * 0.62}px, ${H + 30}px)`;
    await mgWait(60, run);
    mgFinger.style.transition = ""; mgFinger.style.opacity = "1";
    mgFinger.style.transform = `translate(${p.x}px, ${p.y}px)`;
    await mgWait(1300, run);
    target.classList.add("hot"); mgFinger.classList.remove("tap"); void mgFinger.offsetWidth; mgFinger.classList.add("tap");
    await mgWait(650, run);
    mgFinger.style.opacity = "0";
    if (i === MG_STEPS.length - 1) {
      mgCam.style.transform = "none"; mg.dataset.s = "5";
      mgCap.classList.add("swap"); await mgWait(300, run);
      mgCap.querySelector("b").textContent = "✓"; mgCap.querySelector("span").textContent = "Pronto! O app fica na sua tela de início";
      mgCap.classList.remove("swap");
      await mgWait(2200, run);
    }
  }
}
instSteps.forEach((li, k) => li.addEventListener("click", () => mgPlay(k)));

let instShown = false; // o passo a passo só abre quando o entregador toca em "Baixar o app"
function syncInstall() {
  const done = installed();
  $("instGo").classList.toggle("hidden", done);
  $("instDone").classList.toggle("hidden", !done);
  $("instSub").textContent = done ? "O app já está na tela inicial deste celular." : "Abre direto da tela inicial, igual um aplicativo. De graça.";
  const show = !done && instShown && !installEvt;
  $("instIos").hidden = !(show && iosSafari);
  $("instIosOther").hidden = !(show && isIOS && !iosSafari);
  $("instOther").hidden = !(show && !isIOS);
  if ($("instIos").hidden) mgStop(); else if (!$("cfg").classList.contains("hidden")) mgPlay(0);
}
$("instGo").addEventListener("click", async () => {
  if (installEvt) {
    const evt = installEvt; installEvt = null;
    evt.prompt();
    await evt.userChoice.catch(() => {});
    syncInstall();
    return;
  }
  instShown = true; syncInstall();
  $("instGo").scrollIntoView?.({ block: "nearest" });
});

function setSwitch(id, on) { $(id).setAttribute("aria-checked", String(on)); }
function syncCfg() {
  syncInstall();
  const on = geoWatch !== null;
  $("cfgGeo").textContent = on && geoSent ? "Ligada ✓" : on ? "Ligando…" : "Bloqueada";
  $("cfgGeo").classList.toggle("bad", !on);
  $("cfgGeoSub").textContent = on ? (geoSent ? "Sempre ligada enquanto o app está aberto. A Central vê onde você está." : "Ligando… procurando o sinal do GPS.")
    : "Bloqueada pelo celular. Libere a localização para este app (toque aqui para tentar de novo).";
  const snd = !soundOff && soundWanted && Boolean(audio);
  setSwitch("cfgSound", snd);
  $("cfgSoundSub").textContent = snd ? "Ligado: o celular apita quando chega entrega." : "Desligado: você não ouve o aviso de entrega nova.";
}
function openCfg() {
  $("cfg").classList.remove("hidden");
  $("cfgVer").textContent = `UBA Entregador · versão ${APP_VERSION}`;
  syncCfg();
}
function closeCfg() { $("cfg").classList.add("hidden"); mgStop(); instShown = false; }
$("cfgOpen").addEventListener("click", openCfg);
$("cfgClose").addEventListener("click", closeCfg);
$("cfg").addEventListener("dblclick", (e) => { if (e.target === $("cfg")) closeCfg(); }); // fora: só dois cliques
$("cfgGeo").addEventListener("click", () => { if (geoWatch === null) geoStart(); });
$("cfgSound").addEventListener("click", () => {
  if (!soundOff && soundWanted && audio) {
    soundOff = true; localStorage.setItem(SOUND_KEY, "0");
  } else {
    unlockAudio(); soundOff = false; soundWanted = true; localStorage.setItem(SOUND_KEY, "1"); beep();
  }
  syncSound(); syncCfg();
});
$("cfgLogout").addEventListener("click", sair);

// ---------- início ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
renderDots();
if (auth?.token) start(); else $("login").classList.remove("hidden");

// Pedido do CHICABA: sem zoom de pinça, sem menu de segurar e sem copiar sem querer (campos de texto continuam normais).
{
  const editable = (t) => t && t.closest && t.closest("input, textarea, select, [contenteditable]");
  document.addEventListener("contextmenu", (e) => { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener("dragstart", (e) => { if (e.target.tagName === "IMG") e.preventDefault(); });
  document.addEventListener("copy", (e) => { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener("selectstart", (e) => { if (!editable(e.target)) e.preventDefault(); });
  ["gesturestart", "gesturechange"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
}
