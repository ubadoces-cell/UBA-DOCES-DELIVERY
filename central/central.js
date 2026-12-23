import { COMBO_GROUP, DAY_NAMES, FEES_CITY, PAY_STAGE_TEXT, TIME_ZONE, bairroKey, brl, compareFee, cleanLocation, collectInfo, mapsUrl, normalizeSettings, paymentText, storeStatus } from "/shared/store.js?v=17";
import { mountTabbar } from "/tabbar.js?v=2";
import { createRinger } from "/music.js?v=1";
import { installed, isIOS } from "/install.js?v=1";
import { MAP_CENTER, googleMapsLink, initials, mapDrivers, mapOrders, sinceText } from "/map-utils.js?v=1";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const KEY = "uba-delivery-painel";
const SOUND_KEY = "uba-delivery-som";

const COLS = [
  { id: "novo", title: "Novos", empty: "Nenhum pedido novo." },
  { id: "confirmado", title: "Confirmados", empty: "Nada confirmado esperando." },
  { id: "preparando", title: "Separando", empty: "Nada sendo separado." },
  { id: "saiu", title: "Em rota", empty: "Ninguém na rua agora." },
];
const NEXT = { novo: "confirmado", confirmado: "preparando", preparando: "saiu", saiu: "entregue" };
const NEXT_LABEL = { novo: "✓ Aceitar pedido", confirmado: "Começar a separar", preparando: "🛵 Saiu pra entrega", saiu: "✓ Entregue" };
const STATUS_LABEL = { novo: "Novo", confirmado: "Confirmado", preparando: "Separando", saiu: "Em rota", entregue: "Entregue", cancelado: "Cancelado" };
const LATE_MIN = 10;

let secret = localStorage.getItem(KEY) || "";
let orders = [];
let board = "ativos";
let mobileCol = "novo";
let settings = null;
// Gravação automática: seção -> true (pronta para gravar) ou false (ainda digitando ou com erro).
const dirty = new Map(); const revs = {}; const saveTimers = {}; const saving = {}; let loadedAt = 0;
const isDirty = (section) => dirty.has(section);
const clean = (section) => { dirty.delete(section); clearTimeout(saveTimers[section]); delete saveTimers[section]; };
// Uma gravação de cada vez, na ordem. keepalive: termina mesmo se a página for atualizada no meio.
let putQueue = Promise.resolve(); let putting = 0;
function putConfig(body) {
  const send = () => api("/api/config", { method: "PUT", body: JSON.stringify(body), keepalive: true });
  const run = putting ? putQueue.then(send) : send();
  putting += 1; putQueue = run.catch(() => {}).finally(() => { putting -= 1; });
  return run;
}
let pixOnline = false;
let dbOnline = true;
let known = null;
let soundOn = false;
let audio = null;
let timers = [];
let view = "pedidos";
let driverLocs = [];
let tabbar = null;

// ---------- utilidades ----------
async function api(path, options = {}) {
  const r = await fetch(path, {
    ...options, cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}`, ...(options.headers || {}) },
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { logout(); throw new Error(data.error || "Senha incorreta."); }
  if (!r.ok) throw new Error(data.error || "Algo deu errado.");
  return data;
}

function toast(msg, bad = false) {
  const t = document.createElement("div");
  t.className = `toast${bad ? " bad" : ""}`; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}

const dayKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(d));
const hhmm = (d) => new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date(d));
const minutesSince = (d) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 60000));
function ageText(d) {
  const m = minutesSince(d);
  if (m < 1) return "agora";
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  return `há ${h}h${String(m % 60).padStart(2, "0")}`;
}
const num = (v) => (v === "" || v == null ? "" : Number(v).toFixed(2).replace(".", ","));
const parseNum = (v) => Number(String(v || "0").replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")) || 0;

// ---------- entrar / sair ----------
function logout() {
  dropPush(); ringer.stop(); $("ring").hidden = true; orders = []; known = null;
  localStorage.removeItem(KEY); secret = "";
  timers.forEach(clearInterval); timers = [];
  $("app").classList.add("hidden"); $("login").classList.remove("hidden");
}
$("logout").addEventListener("click", logout);

// ---------- configurações ----------
$("openConfig").addEventListener("click", () => showView("config"));
const STEP_ROWS = [["abriu", "Abriram o site"], ["abriu_rede", "…por dentro do Instagram ou outro app"], ["sacola", "Puseram algo na sacola"], ["entrega", "Foram para o endereço"],
  ["gps_falhou", "Não conseguiram marcar a localização"], ["pagamento", "Chegaram no pagamento"], ["pedido", "Fizeram o pedido"], ["whatsapp", "Pediram pelo WhatsApp"]];
async function loadSteps() {
  try {
    const { passos } = await api("/api/passos");
    $("stepsBody").innerHTML = STEP_ROWS.map(([k, label]) => `<tr class="st-${k}"><td>${label}</td><td>${passos[k]?.today || 0}</td><td>${passos[k]?.week || 0}</td></tr>`).join("");
  } catch (error) { $("stepsBody").innerHTML = `<tr><td colspan="3">${esc(error.message)}</td></tr>`; }
}
async function loadZero() {
  $("zWord").value = ""; $("zGo").disabled = true; $("zInfo").textContent = "Contando…";
  try {
    const c = await api("/api/zerar");
    $("zInfo").textContent = c.orders || c.credit
      ? `Agora tem ${c.orders} pedido${c.orders === 1 ? "" : "s"} de ${c.customers} cliente${c.customers === 1 ? "" : "s"}${c.credit > 0 ? ` e ${brl(c.credit)} de crédito de troco` : ""}.${c.open ? ` Atenção: ${c.open} ainda em andamento.` : ""}`
      : "Está tudo zerado: nenhum pedido.";
    $("zInfo").classList.toggle("warn", c.open > 0);
  } catch (error) { $("zInfo").textContent = error.message; }
}
$("zWord").addEventListener("input", () => { $("zGo").disabled = $("zWord").value.trim().toUpperCase() !== "ZERAR"; });
$("zForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("zGo"); btn.disabled = true; btn.textContent = "Zerando…";
  try {
    const r = await api("/api/zerar", { method: "POST", body: JSON.stringify({ confirma: $("zWord").value }) });
    toast(`Tudo zerado: ${r.apagados.orders} pedido${r.apagados.orders === 1 ? "" : "s"} apagado${r.apagados.orders === 1 ? "" : "s"} ✓`);
    await Promise.all([loadOrders(), loadConfig()]);
  } catch (error) { toast(error.message, true); }
  btn.textContent = "Zerar tudo"; loadZero();
});
$("view-config").addEventListener("click", (e) => {
  const go = e.target.closest("[data-goto]");
  if (go) showView(go.dataset.goto);
});
$("cfgOut").addEventListener("click", logout);
$("pwShow").addEventListener("change", (e) => { for (const id of ["pwNow", "pwNew", "pwAgain"]) $(id).type = e.target.checked ? "text" : "password"; });
$("pwForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("pwMsg"); const btn = $("pwGo"); const next = $("pwNew").value.trim();
  const say = (t, bad) => { msg.textContent = t; msg.className = bad ? "err" : "pw-ok"; };
  if (next !== $("pwAgain").value.trim()) { say("As duas senhas novas estão diferentes.", true); return; }
  btn.disabled = true; btn.textContent = "Trocando…"; say("");
  try {
    await api("/api/senha", { method: "POST", body: JSON.stringify({ atual: $("pwNow").value, nova: next }) });
    secret = next; localStorage.setItem(KEY, secret);
    syncPush(); // a troca desliga os avisos de todos; este aparelho liga de novo
    $("pwForm").reset(); $("pwShow").dispatchEvent(new Event("change"));
    say("Senha trocada ✓ Os outros aparelhos vão pedir a senha nova.");
  } catch (error) { say(error.message, true); }
  btn.disabled = false; btn.textContent = "Trocar senha";
});

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  secret = $("pwd").value.trim();
  $("loginErr").classList.add("hidden");
  try {
    await api("/api/orders?days=1");
    localStorage.setItem(KEY, secret);
    start();
  } catch (error) {
    $("loginErr").textContent = error.message; $("loginErr").classList.remove("hidden");
    $("login").classList.remove("hidden");
  }
});

async function start() {
  $("login").classList.add("hidden"); $("app").classList.remove("hidden");
  setupTabbar();
  syncSoundBar(); syncPush();
  await Promise.all([loadOrders(), loadConfig()]);
  timers.forEach(clearInterval);
  timers = [
    setInterval(loadOrders, 10000),
    setInterval(() => { renderOrders(); if (settings) renderStore(); if (view === "mapa") renderMap(); }, 30000),
  ];
}

// ---------- som e avisos ----------
const ringer = createRinger();
let testing = false;
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const askable = () => "Notification" in window && Notification.permission === "default";

function syncSoundBar() {
  soundOn = Boolean(audio) && audio.state === "running";
  $("soundBar").classList.toggle("hidden", soundOn && !askable());
  $("soundTxt").innerHTML = soundOn ? "🔔 <b>Ligue os avisos</b> para saber do pedido com o app fechado."
    : orders.some((o) => o.status === "novo") ? "🔇 <b>Tem pedido esperando!</b> Toque para ligar a música." : "🔔 <b>Ative o som</b> para ouvir quando chegar pedido novo.";
}
async function wakeAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = "playback"; // iPhone: toca mesmo com a chave no silencioso
    if (!audio) { audio = new AudioContext(); audio.onstatechange = () => { syncSoundBar(); syncRing(); }; }
    if (audio.state !== "running") await audio.resume();
  } catch { /* sem áudio */ }
  syncSoundBar(); syncRing();
}
$("soundOn").addEventListener("click", async () => {
  // A permissão vem primeiro: o iPhone só aceita o pedido logo depois do toque.
  const ask = askable() ? Notification.requestPermission() : null;
  localStorage.setItem(SOUND_KEY, "1");
  await wakeAudio();
  if (soundOn && !ringer.on) beep();
  if (ask) await ask.catch(() => {});
  await syncPush(); syncSoundBar();
  toast(soundOn ? "Som e avisos ligados" : "Não deu para ligar o som. Toque de novo.", !soundOn);
});
// O navegador só libera som depois de um toque: religa sozinho em qualquer toque se já foi ligado antes.
document.addEventListener("pointerup", () => { if (localStorage.getItem(SOUND_KEY) && audio?.state !== "running") wakeAudio(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && secret) { if (audio) wakeAudio(); loadOrders(); refreshConfig(); } });

// Música e faixa amarela enquanto existir pedido sem aceitar.
const waitingNew = () => orders.filter((o) => o.status === "novo").sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
function syncRing() {
  const list = secret ? waitingNew() : []; const o = list[0];
  $("ring").hidden = !o;
  if (o) {
    $("ringTitle").textContent = list.length > 1 ? `${list.length} pedidos esperando · #${o.id}` : `Pedido novo #${o.id}`;
    $("ringSub").textContent = `${o.customer.name} · ${o.customer.bairro} · ${brl(o.total)}`;
    $("ringOk").dataset.id = o.id;
  }
  if (o && soundOn) ringer.start(audio); else if (!testing || !soundOn) ringer.stop();
  document.title = o ? `(${list.length}) Pedido novo! · UBA Central` : "UBA Delivery Central";
  syncSoundBarText();
}
function syncSoundBarText() { if (!soundOn) syncSoundBar(); }
$("ringOk").addEventListener("click", async (e) => {
  const btn = e.currentTarget; await setStatus(btn, Number(btn.dataset.id), "confirmado"); btn.disabled = false;
});
$("ringSee").addEventListener("click", () => { mobileCol = "novo"; showBoard("ativos"); });

// Avisos com o app fechado (Web Push): liga este aparelho no servidor.
const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (k.length % 4)) % 4)), (c) => c.charCodeAt(0));
let pushState = "off";
async function syncPush() {
  pushState = !canPush ? "none" : Notification.permission === "denied" ? "denied" : "off";
  if (canPush && Notification.permission === "granted" && secret) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const { key } = await api("/api/push");
      const bytes = keyBytes(key);
      let sub = await reg.pushManager.getSubscription();
      const old = sub?.options?.applicationServerKey && new Uint8Array(sub.options.applicationServerKey);
      if (old && (old.length !== bytes.length || old.some((v, i) => v !== bytes[i]))) { await sub.unsubscribe(); sub = null; }
      sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      await api("/api/push", { method: "POST", body: JSON.stringify({ action: "ligar", subscription: sub.toJSON() }) });
      pushState = "on";
    } catch (error) { console.warn(error); pushState = "erro"; }
  }
  renderPush();
}
// Saiu da Central: este aparelho para de receber avisos.
function dropPush() {
  if (!canPush) return;
  const auth = secret; pushState = "off";
  navigator.serviceWorker.getRegistration().then(async (reg) => {
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    if (auth) await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth}` }, body: JSON.stringify({ action: "desligar", endpoint: sub.endpoint }) }).catch(() => {});
    if (!secret) await sub.unsubscribe();
  }).catch(() => {});
}
function renderPush() {
  $("pushTxt").textContent = {
    on: "Ligados ✓ O pedido novo chega aqui mesmo com o app fechado, e o aviso se repete por uns 4 minutos até alguém aceitar.",
    off: "Desligados. Ligue para saber do pedido novo mesmo com o app fechado.",
    denied: "Bloqueados neste aparelho. Libere as notificações da UBA Central nos ajustes do celular ou do navegador.",
    erro: "Não deu para ligar agora. Confira a internet e tente de novo.",
    none: isIOS && !installed() ? "No iPhone, primeiro instale a Central pelo botão amarelo e abra pelo ícone. Aí dá para ligar os avisos." : "Este navegador não recebe avisos com o app fechado.",
  }[pushState];
  $("pushOn").classList.toggle("hidden", !["off", "erro"].includes(pushState));
  $("pushTest").classList.toggle("hidden", pushState !== "on");
}
$("pushOn").addEventListener("click", () => $("soundOn").click());
$("pushTest").addEventListener("click", async () => {
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    const r = await api("/api/push", { method: "POST", body: JSON.stringify({ action: "testar", endpoint: sub?.endpoint || "" }) });
    toast(r.ok ? "Aviso enviado. Ele chega em alguns segundos." : "O aviso não saiu. Ligue os avisos de novo.", !r.ok);
  } catch (error) { toast(error.message, true); }
});
$("ringTest").addEventListener("click", async () => {
  if (ringer.on) return;
  testing = true; await wakeAudio();
  if (soundOn) ringer.start(audio);
  setTimeout(() => { testing = false; syncRing(); }, 7500);
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "pedidos" && secret) { showBoard("ativos"); loadOrders(); } });
}

function beep(notes = [880, 1175, 1568]) {
  if (!audio) return;
  const t = audio.currentTime;
  notes.forEach((f, i) => {
    const d = i * 0.22;
    const o = audio.createOscillator(); const g = audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.4, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.2);
    o.connect(g).connect(audio.destination); o.start(t + d); o.stop(t + d + 0.22);
  });
}

function alertNew(fresh) {
  // Com os avisos ligados, quem mostra a notificação é o servidor; aqui é só para quem não conseguiu ligar.
  if (pushState !== "on" && "Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker?.getRegistration().then((reg) => {
      for (const o of fresh) reg?.showNotification(`Pedido novo #${o.id}`, { body: `${o.customer.bairro} · ${brl(o.total)}`, tag: `pedido-${o.id}`, icon: "/assets/img/central-192.png" });
    }).catch(() => {});
  }
  if (navigator.vibrate) navigator.vibrate([400, 150, 400]);
  toast(fresh.length === 1 ? `Pedido novo #${fresh[0].id}!` : `${fresh.length} pedidos novos!`);
}

// Cliente não pagou na entrega: alerta vermelho (mesmo padrão do pedido novo, som mais grave).
function alertRefused(list) {
  document.title = `(!) Cliente não pagou #${list[0].id} · UBA Central`;
  setTimeout(syncRing, 20000);
  if (soundOn) { beep([392, 330, 262]); setTimeout(() => beep([392, 330, 262]), 1100); }
  if (navigator.vibrate) navigator.vibrate([400, 150, 400]);
  toast(list.length === 1 ? `⚠️ Cliente não pagou o pedido #${list[0].id} · pedido voltando` : `⚠️ ${list.length} pedidos voltando: cliente não pagou`, true);
}

// ---------- pedidos ----------
async function loadOrders() {
  try {
    const data = await api("/api/orders?days=3");
    const ids = new Set(data.orders.map((o) => o.id));
    if (known) {
      const fresh = data.orders.filter((o) => !known.has(o.id) && o.status === "novo");
      if (fresh.length) alertNew(fresh);
      const wasPending = new Set(orders.filter((o) => o.pix && o.pix.status !== "pago").map((o) => o.id));
      const nowPaid = data.orders.filter((o) => wasPending.has(o.id) && o.pix?.status === "pago");
      if (nowPaid.length) { if (soundOn) beep([1046, 1318]); toast(`Pix do pedido #${nowPaid[0].id} chegou ✓`); }
    }
    if (known) {
      const was = new Map(orders.map((o) => [o.id, o.payStage]));
      const refused = data.orders.filter((o) => o.payStage === "nao_pagou" && was.get(o.id) !== "nao_pagou");
      if (refused.length) alertRefused(refused);
      const said = data.orders.filter((o) => o.payStage === "cliente_pagou" && was.get(o.id) !== "cliente_pagou");
      if (said.length) { if (soundOn) beep([1046, 1318]); toast(`#${said[0].id}: cliente diz que pagou o entregador 💸`); }
    }
    known = ids;
    orders = data.orders;
    driverLocs = data.drivers || [];
    renderOrders(); syncRing();
    if (view === "mapa") renderMap();
  } catch (error) { console.warn(error); }
}

function renderKpis() {
  const today = dayKey(Date.now());
  const todays = orders.filter((o) => dayKey(o.createdAt) === today && o.status !== "cancelado");
  // Vendas = alfajores (itens menos crédito do troco usado); Entregas = taxas de entrega cobradas.
  const sales = todays.reduce((s, o) => s + Math.max(0, (o.subtotal || 0) - (o.creditUsed || 0)), 0);
  const fees = todays.reduce((s, o) => s + (o.fee || 0), 0);
  const waiting = orders.filter((o) => o.status === "novo").length;
  $("kNew").textContent = waiting;
  $("kToday").textContent = todays.length;
  $("kMoney").textContent = brl(sales);
  $("kFees").textContent = brl(fees);
  $("kAvg").textContent = brl(todays.length ? sales / todays.length : 0);
  tabbar?.badge("pedidos", waiting ? String(waiting) : "");
  $("clock").textContent = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date());
}

function renderOrders() {
  renderKpis();
  document.querySelectorAll("#modeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.board === board));
  $("board").classList.toggle("hidden", board !== "ativos");
  $("colTabs").classList.toggle("hidden", board !== "ativos");
  $("finished").classList.toggle("hidden", board !== "finalizados");
  if (board === "finalizados") return renderFinished();

  const byCol = Object.fromEntries(COLS.map((c) => [c.id, []]));
  for (const o of orders) if (byCol[o.status]) byCol[o.status].push(o);
  for (const list of Object.values(byCol)) list.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  $("colTabs").innerHTML = COLS.map((c) => `<button data-col="${c.id}" class="${c.id === mobileCol ? "on" : ""}">${c.title}<b>${byCol[c.id].length}</b></button>`).join("");
  $("board").innerHTML = COLS.map((c) => `<div class="col${c.id === mobileCol ? " show" : ""}" data-col="${c.id}">
    <div class="col-head"><b>${c.title}</b><span>${byCol[c.id].length}</span></div>
    <div class="cards">${byCol[c.id].length ? byCol[c.id].map(card).join("") : `<div class="col-empty">${c.empty}</div>`}</div></div>`).join("");
}

function pixTag(o) {
  if (!o.pix) return "";
  return o.pix.status === "pago"
    ? `<span class="tag ok">PIX PAGO ✓${o.pix.paidAt ? ` ${hhmm(o.pix.paidAt)}` : ""}</span>`
    : `<span class="tag wait">Pix aguardando</span>`;
}

// Resultado da conferência automática entre o GPS e o endereço digitado.
function geoInfo(c) {
  const l = c.location;
  if (!l) return { ok: false, text: "Sem localização fixa: confirme o local no WhatsApp" };
  const k = l.check || {};
  const onde = [k.gpsStreet, k.gpsBairro].filter(Boolean).join(", ");
  if (k.suggest) return { ok: false, text: `GPS no bairro ${k.suggest.bairro} (${k.suggest.active ? `taxa ${brl(k.suggest.fee)}` : "sem entrega"}), mas o cliente ${k.suggest.confirmed ? "garantiu que é" : "escolheu"} ${c.bairro}. Confirme antes de enviar` };
  if (k.status === "confere") return { ok: true, text: "GPS confere com o endereço" };
  if (k.status === "bairro_confere") return { ok: true, text: `GPS no mesmo bairro${k.gpsBairro ? ` (${k.gpsBairro})` : ""}` };
  if (k.status === "rua_diferente") return { ok: false, text: `GPS em outra rua${onde ? `: ${onde}` : ""}. Confirme com o cliente` };
  if (k.status === "diferente") return { ok: false, text: `GPS em outro lugar${onde ? `: ${onde}` : ""}${k.gpsCity && !onde.includes(k.gpsCity) ? ` (${k.gpsCity})` : ""}. Confirme com o cliente` };
  return { ok: true, text: "GPS marcado (não deu para conferir a rua)" };
}

function links(o) {
  const c = o.customer;
  const phone = c.phone.length <= 11 ? `55${c.phone}` : c.phone;
  const maps = mapsUrl(c);
  return { wa: `https://wa.me/${phone}`, maps };
}

function driverName(id) { return settings?.drivers?.find((d) => d.id === id)?.name || ""; }

function driverSelect(o) {
  const drivers = settings?.drivers || [];
  if (!drivers.length || ["entregue", "cancelado"].includes(o.status)) return "";
  const known = !o.driverId || drivers.some((d) => d.id === o.driverId);
  return `<label class="drv${o.driverId ? " set" : ""}"><span>🏍️</span><select data-driver="${o.id}" aria-label="Entregador do pedido #${o.id}">
    <option value="">Entregador: —</option>
    ${drivers.map((d) => `<option value="${esc(d.id)}"${d.id === o.driverId ? " selected" : ""}>${esc(d.name)}</option>`).join("")}
    ${known ? "" : `<option value="${esc(o.driverId)}" selected>(removido)</option>`}
  </select></label>`;
}

// Troco em dinheiro: a Central escolhe, na hora de entregar, se devolveu o troco ou se o cliente deixou de crédito no app.
const chgChoice = {};
const chgDefault = (o) => (o.payment?.changeVia === "credito" ? "credito" : "dinheiro");
function changeSelect(o) {
  const p = o.payment || {};
  if (p.method !== "dinheiro" || !(p.change > 0) || p.changeVia === "pix" || ["entregue", "cancelado"].includes(o.status)) return "";
  const pick = chgChoice[o.id] || chgDefault(o);
  return `<label class="drv chg${pick === "credito" ? " set" : ""}"><span>💰</span><select data-chg="${o.id}" aria-label="Troco do pedido #${o.id}">
    <option value="dinheiro"${pick === "dinheiro" ? " selected" : ""}>Troco ${brl(p.change)} em dinheiro</option>
    <option value="credito"${pick === "credito" ? " selected" : ""}>Troco ${brl(p.change)} de crédito</option>
  </select></label>`;
}
const creditTags = (o) => `${o.changeCredit > 0 ? `<div><span class="tag ok credit-tag">💰 ${brl(o.changeCredit)} virou crédito</span></div>` : ""}${o.creditUsed > 0 ? `<div><span class="tag ok credit-tag">💰 Crédito do troco usado: −${brl(o.creditUsed)}</span></div>` : ""}`;

function collectedText(o) {
  const c = o.collected;
  if (!c) return "";
  const how = { pix_online: "Pix pelo site", pix_qr: "Pix (QR na entrega)", pix: "Pix", dinheiro: "dinheiro", cartao: "cartão", credito: "crédito do app" }[c.method] || c.method;
  return `Recebido ${brl(c.amount)} · ${how}${c.by ? ` · ${esc(driverName(c.by) || c.by)}` : ""}`;
}

// Etapa do pagamento na chegada (chip) e, quando precisa, o botão para a Central confirmar na mão.
const stageClass = { aguardando: "wait", cliente_pagou: "wait", confirmado: "ok", nao_pagou: "bad" };
const needsPayStep = (o) => o.status === "saiu" && collectInfo(o).kind !== "pago" && (o.payStage ? o.payStage !== "confirmado" : Boolean(o.driverId));
function stageBlock(o) {
  if (!o.payStage || ["entregue", "cancelado"].includes(o.status)) return "";
  if (o.payStage === "nao_pagou") {
    return `<div class="stage-alert" role="alert"><b>⚠️ Cliente não pagou — pedido voltando</b><span>${esc(driverName(o.driverId) || "O entregador")} está voltando com o pedido.</span>
      <div class="stage-acts"><button data-resend="${o.id}">Reenviar</button><button data-pay="${o.id}">Recebi o pagamento</button></div></div>`;
  }
  return `<div><span class="tag ${stageClass[o.payStage]} stage-chip">${PAY_STAGE_TEXT[o.payStage]}</span></div>`;
}

// Entregador aceitou o pedido no app (entrega atual dele).
const acceptedTag = (o) => o.acceptedAt && o.driverId && o.status !== "entregue" && o.status !== "cancelado"
  ? `<div><span class="tag ok" title="Aceito às ${hhmm(o.acceptedAt)}">🟢 Entregador a caminho · aceito às ${hhmm(o.acceptedAt)}</span></div>` : "";

function card(o) {
  const c = o.customer;
  const late = o.status === "novo" && minutesSince(o.createdAt) >= LATE_MIN;
  const { wa, maps } = links(o);
  const pixPending = o.pix && o.pix.status !== "pago";
  return `<article class="card ${o.status}${late ? " late" : ""}">
    <div class="card-top"><b>#${o.id}</b><span class="age${late ? " warn" : ""}" title="Pedido às ${hhmm(o.createdAt)}">${ageText(o.createdAt)} · ${hhmm(o.createdAt)}</span></div>
    <div><div class="who">${esc(c.name)}</div>
      <div class="where">${esc(c.street)}, ${esc(c.number)}${c.complement ? ` (${esc(c.complement)})` : ""} · <b>${esc(c.bairro)}</b>${c.reference ? `<br>Ref.: ${esc(c.reference)}` : ""}${(() => { const g = geoInfo(c); return g.ok === null ? `<br><span class="tag">${esc(g.text)}</span>` : `<br><span class="tag ${g.ok ? "ok" : "wait"}">${g.ok ? "📍" : "⚠️"} ${esc(g.text)}</span>`; })()}</div></div>
    <ul class="items">${o.items.map((i) => `<li><b>${i.qty}x</b>${esc(i.name)}</li>`).join("")}</ul>
    ${o.notes ? `<div class="note">📝 ${esc(o.notes)}</div>` : ""}
    <div class="money-line"><b>${brl(o.total)}</b>${pixTag(o)}</div>
    <div class="pay">${esc(paymentText(o.payment))}${o.fee ? ` · entrega ${brl(o.fee)}` : ""}</div>
    ${o.promo ? `<div><span class="tag ok promo-tag">🎁 ${esc(o.promo)}</span></div>` : ""}
    ${creditTags(o)}
    ${stageBlock(o)}
    ${acceptedTag(o)}
    ${driverSelect(o)}${changeSelect(o)}
    ${needsPayStep(o) && o.payStage !== "nao_pagou" ? `<button class="btn go" data-pay="${o.id}">💸 Confirmar pagamento</button>` : NEXT[o.status] && !(o.payStage === "nao_pagou") ? `<button class="btn go" data-set="${NEXT[o.status]}" data-id="${o.id}">${NEXT_LABEL[o.status]}</button>` : ""}
    <div class="mini">
      <a href="${wa}" target="_blank" rel="noopener">WhatsApp</a>
      <a href="${maps}" target="_blank" rel="noopener">${c.location ? "📍 Mapa exato" : "Mapa"}</a>
      ${pixPending ? `<button data-qr="${o.id}">Mostrar QR</button><button data-check="${o.id}">Verificar Pix</button>` : ""}
      <button data-print="${o.id}">Imprimir</button>
      <button class="x" data-set="cancelado" data-id="${o.id}" title="Cancelar pedido">Cancelar</button>
    </div>
  </article>`;
}

function renderFinished() {
  const today = dayKey(Date.now());
  const list = orders.filter((o) => ["entregue", "cancelado"].includes(o.status) && dayKey(o.createdAt) === today)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  $("finished").innerHTML = `<div class="frow h"><span>Pedido</span><span>Hora</span><span>Cliente</span><span>Pagamento</span><span>Total</span><span>Situação</span></div>`
    + (list.length ? list.map((o) => `<div class="frow"><b>#${o.id}</b><span>${hhmm(o.createdAt)}</span><span>${esc(o.customer.name)} · ${esc(o.customer.bairro)}</span>
      <span class="muted">${esc(paymentText(o.payment))}${o.collected ? `<br><span class="got">${collectedText(o)}</span>` : ""}${o.changeCredit > 0 ? `<br><span class="got">💰 ${brl(o.changeCredit)} virou crédito</span>` : ""}${o.creditUsed > 0 ? `<br><span class="got">💰 crédito usado −${brl(o.creditUsed)}</span>` : ""}</span><b>${brl(o.total)}</b>
      <span><span class="tag ${o.status === "entregue" ? "ok" : "bad"}">${STATUS_LABEL[o.status]}</span> ${o.pix?.status === "pago" ? '<span class="tag ok">Pix ✓</span>' : ""}</span></div>`).join("")
      : `<div class="frow"><span class="muted" style="grid-column:1/-1;text-align:center;padding:16px">Nenhum pedido finalizado hoje ainda.</span></div>`);
}

function showQr(o) {
  const el = document.createElement("div");
  el.className = "modal";
  el.innerHTML = `<div class="modal-in"><button class="close" aria-label="Fechar">×</button>
    <h2>Pedido #${o.id}</h2><div class="muted">${esc(o.customer.name)} · <b style="color:var(--text)">${brl(o.total)}</b></div>
    ${o.pix.image ? `<img src="data:image/png;base64,${o.pix.image}" alt="QR Code Pix">` : ""}
    <div class="qr-state">Aguardando pagamento…</div><p class="hint">Esta tela confirma sozinha quando o Pix cair.</p></div>`;
  document.body.append(el);
  const stop = () => { clearInterval(t); el.remove(); };
  el.addEventListener("click", (e) => { if (e.target.closest(".close")) stop(); });
  el.addEventListener("dblclick", (e) => { if (e.target === el) stop(); }); // fora: só dois cliques
  const t = setInterval(async () => {
    try {
      const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id: o.id, action: "verificarPix" }) });
      if (order.pix?.status === "pago") {
        el.querySelector(".modal-in").classList.add("paid");
        el.querySelector(".qr-state").textContent = "PIX PAGO ✓";
        el.querySelector(".hint").textContent = "Pode entregar!";
        el.querySelector("img")?.remove();
        if (soundOn) beep([1046, 1318]);
        orders = orders.map((x) => (x.id === order.id ? order : x)); renderOrders();
        clearInterval(t);
      }
    } catch { /* tenta de novo */ }
  }, 4000);
}

function printOrder(o) {
  const c = o.customer;
  $("printArea").innerHTML = `<h2>UBA Delivery · #${o.id}</h2><div>${hhmm(o.createdAt)} · ${new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE }).format(new Date(o.createdAt))}</div><hr>
    <div class="big">${esc(c.name)}</div><div>${esc(c.phone)}</div>
    <div>${esc(c.street)}, ${esc(c.number)}${c.complement ? ` (${esc(c.complement)})` : ""}</div><div><b>${esc(c.bairro)}</b></div>${c.reference ? `<div>Ref.: ${esc(c.reference)}</div>` : ""}${c.location ? `<div>Localização: ${c.location.lat}, ${c.location.lng}</div>` : ""}<hr>
    ${o.items.map((i) => `<div class="r"><span>${i.qty}x ${esc(i.name)}</span><span>${brl(i.total)}</span></div>`).join("")}<hr>
    <div class="r"><span>Entrega</span><span>${o.promo ? "grátis (1º pedido)" : brl(o.fee)}</span></div>${o.creditUsed > 0 ? `<div class="r"><span>Crédito do troco</span><span>−${brl(o.creditUsed)}</span></div>` : ""}<div class="r big"><span>Total</span><span>${brl(o.total)}</span></div>
    <div>${esc(paymentText(o.payment))}${o.pix?.status === "pago" ? " · PAGO" : ""}</div>${o.notes ? `<hr><div>Obs.: ${esc(o.notes)}</div>` : ""}`;
  window.print();
}

async function confirmPay(btn, id) {
  btn.disabled = true;
  try {
    const o0 = orders.find((x) => x.id === id);
    const credit = o0 && changeSelect(o0) && (chgChoice[id] || chgDefault(o0)) === "credito" ? o0.payment.change : 0;
    const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id, action: "pagamento", method: o0?.payment?.method, ...(credit > 0 ? { changeCredit: credit } : {}) }) });
    orders = orders.map((o) => (o.id === order.id ? order : o)); renderOrders();
    toast(`#${id}: pagamento confirmado ✅ Já pode marcar como entregue`);
  } catch (error) { toast(error.message, true); btn.disabled = false; }
}

async function resend(btn, id) {
  btn.disabled = true;
  try {
    const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id, action: "reenviar" }) });
    orders = orders.map((o) => (o.id === order.id ? order : o)); renderOrders();
    toast(`#${id} reenviado: o entregador pode tentar de novo`);
  } catch (error) { toast(error.message, true); btn.disabled = false; }
}

async function setStatus(btn, id, status) {
  btn.disabled = true;
  try {
    // Entregando pedido em dinheiro com troco: manda se o cliente deixou o troco de crédito.
    const o0 = orders.find((x) => x.id === id);
    const credit = status === "entregue" && o0 && changeSelect(o0) && (chgChoice[id] || chgDefault(o0)) === "credito" ? o0.payment.change : 0;
    const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id, status, ...(credit > 0 ? { changeCredit: credit } : {}) }) });
    orders = orders.map((o) => (o.id === order.id ? order : o));
    if (status !== "cancelado" && status !== "entregue" && window.matchMedia("(max-width:1023px)").matches) mobileCol = status;
    renderOrders(); syncRing();
    toast(status === "cancelado" ? `Pedido #${id} cancelado` : credit > 0 ? `#${id}: entregue · ${brl(credit)} ficou de crédito do cliente 💰` : `#${id}: ${STATUS_LABEL[status]}`);
  } catch (error) { toast(error.message, true); btn.disabled = false; }
}

document.addEventListener("click", async (e) => {
  const bm = e.target.closest("[data-board]");
  if (bm) { board = bm.dataset.board; renderOrders(); return; }
  const mf = e.target.closest("[data-mapfilter]");
  if (mf) { setMapFilter(mf.dataset.mapfilter); return; }
  const fo = e.target.closest("[data-focus]");
  if (fo) { focusOnMap(fo.dataset.focus); return; }
  if (e.target.closest("#mapFit")) { fitMap(); return; }
  const col = e.target.closest("#colTabs [data-col]");
  if (col) { mobileCol = col.dataset.col; renderOrders(); return; }
  const mode = e.target.closest("[data-mode]");
  if (mode) { saveMode(mode.dataset.mode); return; }
  const q = e.target.closest("[data-qr]");
  if (q) { const o = orders.find((x) => x.id === Number(q.dataset.qr)); if (o?.pix) showQr(o); return; }
  const pr = e.target.closest("[data-print]");
  if (pr) { const o = orders.find((x) => x.id === Number(pr.dataset.print)); if (o) printOrder(o); return; }
  const ck = e.target.closest("[data-check]");
  if (ck) {
    ck.disabled = true; ck.textContent = "Conferindo…";
    try {
      const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id: Number(ck.dataset.check), action: "verificarPix" }) });
      orders = orders.map((o) => (o.id === order.id ? order : o)); renderOrders();
      toast(order.pix?.status === "pago" ? `Pix do #${order.id} chegou ✓` : "O Pix ainda não chegou.", order.pix?.status !== "pago");
    } catch (error) { toast(error.message, true); renderOrders(); }
    return;
  }
  const pay = e.target.closest("[data-pay]");
  if (pay) { confirmPay(pay, Number(pay.dataset.pay)); return; }
  const rs = e.target.closest("[data-resend]");
  if (rs) { resend(rs, Number(rs.dataset.resend)); return; }
  const s = e.target.closest("[data-set]");
  if (s) {
    const id = Number(s.dataset.id);
    if (s.dataset.set === "cancelado" && !confirm(`Cancelar o pedido #${id}?`)) return;
    setStatus(s, id, s.dataset.set);
    return;
  }
  const save = e.target.closest("[data-save]");
  if (save) { saveSection(save.dataset.save, save); return; }
  if (e.target.closest(".del")) {
    const tr = e.target.closest("tr"); const name = tr.querySelector('[data-k="name"]').value.trim();
    if (tr.dataset.id && !confirm(`Tirar ${name || "este entregador"}? Ele não entra mais no app.`)) return;
    tr.remove(); touched("entregadores");
  }
});

document.addEventListener("change", async (e) => {
  const chg = e.target.closest("[data-chg]");
  if (chg) { chgChoice[Number(chg.dataset.chg)] = chg.value; chg.closest(".chg")?.classList.toggle("set", chg.value === "credito"); return; }
  const sel = e.target.closest("[data-driver]");
  if (!sel) return;
  const id = Number(sel.dataset.driver);
  sel.disabled = true;
  try {
    const { order } = await api("/api/orders", { method: "PATCH", body: JSON.stringify({ id, action: "atribuir", driverId: sel.value || null }) });
    orders = orders.map((o) => (o.id === order.id ? order : o)); renderOrders();
    toast(order.driverId ? `#${id} com ${driverName(order.driverId)} 🏍️` : `#${id} sem entregador`);
  } catch (error) { toast(error.message, true); renderOrders(); }
});

// ---------- telas e barra de vidro ----------
function showView(next) {
  view = next;
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("hidden", v.id !== `view-${view}`));
  document.body.dataset.view = view;
  window.scrollTo(0, 0);
  tabbar?.refresh();
  if (view === "mapa") openMap();
  if (view === "config") { loadZero(); renderPush(); loadSteps(); }
}
const showBoard = (b) => { board = b; showView("pedidos"); renderOrders(); };

const TAB_OF_VIEW = { pedidos: "pedidos", mapa: "mapa", cardapio: "cardapio", loja: "loja", taxas: "loja", horarios: "loja", pix: "loja", config: "loja", entregadores: "entregadores" };
function setupTabbar() {
  if (tabbar) return;
  tabbar = mountTabbar($("tabbarHost"), {
    active: () => TAB_OF_VIEW[view],
    tabs: [
      { key: "pedidos", label: "Pedidos", items: [
        { label: "Em andamento", run: () => showBoard("ativos"), current: () => view === "pedidos" && board === "ativos" },
        { label: "Finalizados hoje", run: () => showBoard("finalizados"), current: () => view === "pedidos" && board === "finalizados" },
      ] },
      { key: "mapa", label: "Mapa", items: [
        { label: "Entregadores e pedidos", run: () => { showView("mapa"); setMapFilter("tudo"); }, current: () => view === "mapa" && mapFilter === "tudo" },
        { label: "Só entregadores", run: () => { showView("mapa"); setMapFilter("entregadores"); }, current: () => view === "mapa" && mapFilter === "entregadores" },
        { label: "Só pedidos", run: () => { showView("mapa"); setMapFilter("pedidos"); }, current: () => view === "mapa" && mapFilter === "pedidos" },
      ] },
      { key: "cardapio", label: "Cardápio", run: () => showView("cardapio") },
      { key: "loja", label: "Loja", items: [
        { label: "Loja e contato", run: () => showView("loja"), current: () => view === "loja" },
        { label: "Taxas de entrega", run: () => showView("taxas"), current: () => view === "taxas", tag: () => (settings?.freeDelivery ? "Frete grátis" : "") },
        { label: "Horários", run: () => showView("horarios"), current: () => view === "horarios" },
        { label: "Pix pelo site", run: () => showView("pix"), current: () => view === "pix", tag: () => (settings && !pixOnline ? "Desligado" : "") },
        { label: "Configurações", run: () => showView("config"), current: () => view === "config" },
      ] },
      { key: "entregadores", label: "Entregadores", short: "Motoboys", run: () => showView("entregadores") },
    ],
  });
}

// ---------- mapa (Leaflet + OpenStreetMap, sem cadastro) ----------
let map = null;
let mapLayer = null;
let mapFilter = "tudo";
let mapFitted = false;
let leafletLoading = null;
const markers = new Map();

function loadLeaflet() {
  if (window.L) return Promise.resolve();
  leafletLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/vendor/leaflet/leaflet.js?v=1.9.4";
    s.onload = resolve;
    s.onerror = () => { leafletLoading = null; reject(new Error("Não deu para carregar o mapa. Confira a internet.")); };
    document.head.append(s);
  });
  return leafletLoading;
}

async function openMap() {
  try { await loadLeaflet(); } catch (error) { $("mapInfo").textContent = error.message; return; }
  if (!map) {
    const L = window.L;
    map = L.map("map", { zoomControl: true, attributionControl: true }).setView(MAP_CENTER, 14);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(map);
    mapLayer = L.layerGroup().addTo(map);
  }
  requestAnimationFrame(() => { map.invalidateSize(); renderMap(); });
}

function setMapFilter(f) {
  mapFilter = f;
  document.querySelectorAll("#mapSeg [data-mapfilter]").forEach((b) => b.classList.toggle("on", b.dataset.mapfilter === f));
  mapFitted = false;
  renderMap();
}

const STATUS_PIN = { novo: "Novo", confirmado: "Confirmado", preparando: "Separando", saiu: "Em rota" };

function orderPopup(o) {
  const c = o.customer; const l = c.location;
  return `<div class="pop"><b>Pedido #${o.id}</b><span class="pop-st st-${o.status}">${STATUS_PIN[o.status]}</span>
    <div>${esc(c.name)}</div>
    <div class="pop-muted">Endereço escrito: ${esc(c.street)}, ${esc(c.number)} · ${esc(c.bairro)}</div>
    <div class="pop-muted">Entregador: ${o.driverId ? esc(driverName(o.driverId) || "(removido)") : "nenhum ainda"}</div>
    <a href="${googleMapsLink(l.lat, l.lng)}" target="_blank" rel="noopener">Abrir no Google Maps</a></div>`;
}
function driverPopup(d) {
  const withHim = orders.filter((o) => o.driverId === d.id && STATUS_PIN[o.status]);
  return `<div class="pop"><b>🏍️ ${esc(d.name)}</b><span class="pop-st ${d.freshness}">${d.freshness === "live" ? "Ao vivo" : "Sem sinal"}</span>
    <div class="pop-muted">Atualizado ${sinceText(d.updatedAt)}${d.acc ? ` · precisão ~${Math.round(d.acc)} m` : ""}</div>
    <div class="pop-muted">${withHim.length ? `Com ele: ${withHim.map((o) => `#${o.id}`).join(", ")}` : "Sem pedido agora"}</div>
    <a href="${googleMapsLink(d.lat, d.lng)}" target="_blank" rel="noopener">Abrir no Google Maps</a></div>`;
}

function mapItems() {
  const ds = mapFilter === "pedidos" ? [] : mapDrivers(driverLocs);
  const os = mapFilter === "entregadores" ? [] : mapOrders(orders);
  return { ds, os };
}

function renderMap() {
  if (!map || !window.L) return;
  const L = window.L;
  const { ds, os } = mapItems();
  const want = new Map();
  for (const d of ds) {
    want.set(`d:${d.id}`, {
      at: [d.lat, d.lng], popup: driverPopup(d), z: 1000,
      icon: L.divIcon({ className: "pin-wrap", iconSize: [44, 44], iconAnchor: [22, 22], popupAnchor: [0, -22],
        html: `<div class="pin-drv ${d.freshness}"><span>${esc(initials(d.name))}</span><em>${esc(d.name.split(" ")[0])} · ${sinceText(d.updatedAt)}</em></div>` }),
    });
  }
  for (const o of os) {
    want.set(`o:${o.id}`, {
      at: [o.customer.location.lat, o.customer.location.lng], popup: orderPopup(o), z: 0,
      icon: L.divIcon({ className: "pin-wrap", iconSize: [46, 54], iconAnchor: [23, 52], popupAnchor: [0, -48],
        html: `<div class="pin-ord st-${o.status}"><b>#${o.id}</b></div>` }),
    });
  }
  for (const [k, m] of markers) if (!want.has(k)) { mapLayer.removeLayer(m); markers.delete(k); }
  for (const [k, w] of want) {
    let m = markers.get(k);
    const iconHtml = w.icon.options.html;
    if (!m) {
      m = L.marker(w.at, { icon: w.icon, zIndexOffset: w.z, riseOnHover: true, keyboard: true }).bindPopup(w.popup, { maxWidth: 260 });
      m._ubaHtml = iconHtml; m._ubaPop = w.popup;
      mapLayer.addLayer(m); markers.set(k, m);
    } else {
      m.setLatLng(w.at);
      if (m._ubaHtml !== iconHtml) { m.setIcon(w.icon); m._ubaHtml = iconHtml; }
      if (m._ubaPop !== w.popup) { m.setPopupContent(w.popup); m._ubaPop = w.popup; }
    }
  }
  renderMapSide(ds, os);
  const live = ds.filter((d) => d.freshness === "live").length;
  $("mapInfo").textContent = `${ds.length ? `${ds.length} entregador${ds.length === 1 ? "" : "es"} (${live} ao vivo)` : "Nenhum entregador com localização"} · ${os.length} pedido${os.length === 1 ? "" : "s"} em andamento no mapa`;
  if (!mapFitted) { fitMap(); mapFitted = true; }
}

function renderMapSide(ds, os) {
  const noLoc = orders.filter((o) => STATUS_PIN[o.status] && !o.customer?.location).length;
  const drv = mapFilter === "pedidos" ? "" : `<h3>Entregadores</h3>${ds.length ? ds.map((d) => `<button class="mrow-btn" data-focus="d:${esc(d.id)}">
      <i class="dot ${d.freshness}"></i><span><b>${esc(d.name)}</b><small>${d.freshness === "live" ? "Ao vivo" : "Sem sinal"} · ${sinceText(d.updatedAt)}</small></span></button>`).join("")
    : `<p class="hint">Nenhum entregador com o app aberto agora.</p>`}`;
  const ord = mapFilter === "entregadores" ? "" : `<h3>Pedidos</h3>${os.length ? os.map((o) => `<button class="mrow-btn" data-focus="o:${o.id}">
      <i class="dot st-${o.status}"></i><span><b>#${o.id} · ${esc(o.customer.name)}</b><small>${STATUS_PIN[o.status]}${o.driverId ? ` · ${esc(driverName(o.driverId))}` : ""}</small></span></button>`).join("")
    : `<p class="hint">Nenhum pedido em andamento.</p>`}${noLoc ? `<p class="hint">${noLoc} pedido${noLoc === 1 ? "" : "s"} sem localização fixa (não aparece${noLoc === 1 ? "" : "m"} no mapa).</p>` : ""}`;
  $("mapSide").innerHTML = drv + ord;
}

function fitMap() {
  if (!map) return;
  const pts = [...markers.values()].map((m) => m.getLatLng());
  if (!pts.length) map.setView(MAP_CENTER, 14);
  else if (pts.length === 1) map.setView(pts[0], 16);
  else map.fitBounds(window.L.latLngBounds(pts), { paddingTopLeft: [70, 80], paddingBottomRight: [60, 50], maxZoom: 16 });
}

function focusOnMap(key) {
  const m = markers.get(key);
  if (!m) return;
  map.setView(m.getLatLng(), Math.max(map.getZoom(), 16));
  m.openPopup();
  if (window.matchMedia("(max-width:900px)").matches) $("map").scrollIntoView({ behavior: "smooth", block: "center" });
}

// ---------- loja ----------
async function loadConfig() {
  // Com a senha, a configuração vem completa (inclusive os PINs dos entregadores).
  const data = await api("/api/config");
  settings = normalizeSettings(data.settings);
  pixOnline = Boolean(data.pixOnline);
  dbOnline = Boolean(data.database);
  if (!dbOnline) toast("Banco de dados desligado: as alterações não vão salvar.", true);
  renderStore(); renderSettings(); loadedAt = Date.now();
}

function renderStore() {
  const st = storeStatus(settings);
  $("storeBox").classList.toggle("open", st.open);
  $("storeState").textContent = st.open ? "Loja ABERTA" : "Loja FECHADA";
  let why;
  if (settings.mode === "aberto") why = "Aberta na mão (ignora horário)";
  else if (settings.mode === "fechado") why = "Fechada na mão";
  else if (st.open) why = `Automático · fecha às ${st.closesAt}h`;
  else why = st.next ? `Automático · abre ${st.next.label} às ${st.next.opens}h` : "Automático";
  $("storeWhy").textContent = why;
  document.querySelectorAll("[data-mode]").forEach((b) => {
    b.classList.toggle("on", b.dataset.mode === settings.mode);
    b.setAttribute("aria-checked", String(b.dataset.mode === settings.mode));
  });
}

async function saveMode(mode) {
  if (mode === settings.mode) return;
  const prev = settings.mode;
  settings.mode = mode; renderStore();
  try {
    const data = await putConfig({ mode });
    settings = normalizeSettings(data.settings); renderStore();
    toast(mode === "fechado" ? "Loja fechada: ninguém consegue pedir agora" : mode === "aberto" ? "Loja aberta agora" : "Loja no automático");
  } catch (error) { settings.mode = prev; renderStore(); toast(error.message, true); }
}

// ---------- taxas de entrega (áreas e bairros, no jeito do painel do Quero) ----------
// Rascunho da lista: cada mudança vai sozinha para o banco.
let feeDraft = [];
const sortFees = (list) => list.sort((a, b) => a.bairro.localeCompare(b.bairro, "pt-BR", { sensitivity: "base" }));

function renderTaxas() {
  if (isDirty("taxas")) return; // não apaga o que está sendo editado
  feeDraft = sortFees(settings.fees.map((f) => ({ ...f })));
  $("txCity").textContent = FEES_CITY;
  $("txFree").checked = settings.freeDelivery;
  $("txFirst").checked = settings.firstOrderFree;
  $("txDiscOn").checked = settings.feeDiscount > 0;
  $("txDisc").value = settings.feeDiscount > 0 ? String(settings.feeDiscount).replace(".", ",") : "";
  $("c-min").value = settings.minOrder ? num(settings.minOrder) : "";
  $("c-fee").value = num(settings.defaultFee);
  $("c-other").checked = settings.allowOtherBairro;
  syncTaxOpts();
  drawFees();
  renderFrete();
}

function feeCard(f, i) {
  const name = esc(f.bairro);
  return `<article class="bcard${f.active ? "" : " off"}" data-i="${i}" data-key="${esc(bairroKey(f.bairro))}">
    <b class="bcard-name">${name}</b>
    <div class="bseg" role="radiogroup" aria-label="Entrega em ${name}">
      <button type="button" role="radio" data-txact="${i}" data-v="0" aria-checked="${!f.active}" class="${f.active ? "" : "on"}">inativo</button>
      <button type="button" role="radio" data-txact="${i}" data-v="1" aria-checked="${f.active}" class="${f.active ? "on" : ""}">ativo</button>
    </div>
    <div class="bcard-fields">
      <label class="bfield"><span class="bl">Pedido mínimo para o bairro</span><span class="money"><span>R$</span><input data-txk="min" data-i="${i}" inputmode="decimal" value="${num(f.min)}" aria-label="Pedido mínimo em ${name}"></span></label>
      <label class="bfield"><span class="bl">Taxa de entrega</span><span class="money"><span>R$</span><input data-txk="fee" data-i="${i}" inputmode="decimal" value="${num(f.fee)}" aria-label="Taxa de entrega em ${name}"></span></label>
      <button type="button" class="bcard-del" data-txdel="${i}" aria-label="Remover ${name}" title="Remover bairro">×</button>
    </div>
  </article>`;
}

function drawFees() {
  $("txGrid").innerHTML = feeDraft.map(feeCard).join("");
  filterFees(); countFees();
}
function filterFees() {
  const q = bairroKey($("txSearch").value);
  let shown = 0;
  $("txGrid").querySelectorAll(".bcard").forEach((c) => { const on = !q || c.dataset.key.includes(q); c.classList.toggle("hidden", !on); shown += on; });
  $("txEmpty").classList.toggle("hidden", shown > 0 || !feeDraft.length);
}
function countFees() {
  const on = feeDraft.filter((f) => f.active).length;
  $("txCount").textContent = `${on} de ${feeDraft.length} ativo${feeDraft.length === 1 ? "" : "s"}`;
  $("txCount").classList.toggle("none", on === 0);
}
function syncTaxOpts() { $("txDiscBox").classList.toggle("hidden", !$("txDiscOn").checked); }
const feesChanged = (done = true) => touched("taxas", done);
function setActive(i, active) {
  if (active && !(feeDraft[i].fee > 0)) { toast(`Coloque a taxa de ${feeDraft[i].bairro} antes de ativar.`, true); return; }
  feeDraft[i].active = active;
  const card = $("txGrid").querySelector(`.bcard[data-i="${i}"]`);
  card.classList.toggle("off", !active);
  card.querySelectorAll("[data-txact]").forEach((b) => { const on = (b.dataset.v === "1") === active; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  countFees(); feesChanged();
}

$("view-taxas").addEventListener("click", (e) => {
  const act = e.target.closest("[data-txact]");
  if (act) { setActive(Number(act.dataset.txact), act.dataset.v === "1"); return; }
  const del = e.target.closest("[data-txdel]");
  if (del) {
    const i = Number(del.dataset.txdel);
    if (!confirm(`Remover o bairro ${feeDraft[i].bairro} da lista?`)) return;
    feeDraft.splice(i, 1); drawFees(); feesChanged();
    return;
  }
  if (e.target.closest("#txAllOn, #txAllOff")) {
    const active = Boolean(e.target.closest("#txAllOn"));
    if (!active && !confirm("Parar as entregas em todos os bairros agora?")) return;
    feeDraft.forEach((f) => { f.active = active && f.fee > 0; }); drawFees(); feesChanged();
    toast(active ? "Bairros com taxa ativos" : "Todos os bairros inativos");
    return;
  }
  if (e.target.closest("#txSameGo")) {
    if (!$("txSame").value.trim()) { toast("Digite a taxa que vai valer para todos os bairros.", true); $("txSame").focus(); return; }
    const fee = parseNum($("txSame").value);
    if (!confirm(`Trocar a taxa dos ${feeDraft.length} bairros para ${brl(fee)}? As taxas de agora serão perdidas.`)) return;
    feeDraft.forEach((f) => { f.fee = fee; }); drawFees(); feesChanged();
    toast(`Taxa ${brl(fee)} em todos os ${feeDraft.length} bairros`);
  }
});
$("view-taxas").addEventListener("input", (e) => {
  const k = e.target.dataset.txk;
  if (k) { feeDraft[Number(e.target.dataset.i)][k] = parseNum(e.target.value); feesChanged(false); return; }
  if (e.target.id === "txSearch") { filterFees(); return; }
  if (["txDisc", "c-min", "c-fee"].includes(e.target.id)) feesChanged(false);
});
$("view-taxas").addEventListener("change", (e) => {
  if (e.target.dataset.txk) {
    e.target.value = num(parseNum(e.target.value)); const i = Number(e.target.dataset.i);
    if (feeDraft[i].active && !(feeDraft[i].fee > 0)) { setActive(i, false); toast(`${feeDraft[i].bairro} ficou inativo: está sem taxa.`, true); } else feesChanged();
    return;
  }
  if (e.target.id === "txDiscOn") { syncTaxOpts(); if (e.target.checked && !$("txDisc").value) $("txDisc").focus(); }
  if (["txFree", "txFirst", "c-other", "txDisc", "c-min", "c-fee"].includes(e.target.id)) feesChanged();
  // Ligou o desconto sem a porcentagem: espera a pessoa digitar.
  if (e.target.id === "txDiscOn") feesChanged(!e.target.checked || parseNum($("txDisc").value) > 0);
});
$("txAdd").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("txNew").value.replace(/\s+/g, " ").trim().toLocaleUpperCase("pt-BR");
  if (name.length < 2) { toast("Digite o nome do bairro.", true); $("txNew").focus(); return; }
  const key = bairroKey(name);
  let i = feeDraft.findIndex((f) => bairroKey(f.bairro) === key);
  if (i >= 0) toast(`${feeDraft[i].bairro} já está na lista.`, true);
  else {
    const f = { bairro: name, fee: 0, min: 0, active: true };
    feeDraft.push(f); sortFees(feeDraft); i = feeDraft.indexOf(f);
    $("txNew").value = ""; $("txSearch").value = "";
    drawFees(); feesChanged(false); // grava quando a taxa for digitada
  }
  const card = $("txGrid").querySelector(`.bcard[data-i="${i}"]`);
  if (card && !card.classList.contains("hidden")) {
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1600);
    card.querySelector('[data-txk="fee"]').focus({ preventScroll: true });
  }
});

function driverRow(d = { id: "", name: "", pin: "" }) {
  return `<tr data-id="${esc(d.id)}"><td><input data-k="name" maxlength="40" placeholder="Nome do entregador" value="${esc(d.name)}"></td>
    <td><input data-k="pin" inputmode="numeric" maxlength="8" placeholder="Ex.: 4821" value="${esc(d.pin)}" autocomplete="off"></td>
    <td><button type="button" class="del" aria-label="Tirar entregador">×</button></td></tr>`;
}
$("addDriver").addEventListener("click", () => {
  $("drivers").insertAdjacentHTML("beforeend", driverRow());
  $("drivers").lastElementChild.querySelector("input").focus();
});

const HOUR_OPTS = Array.from({ length: 25 }, (_, h) => h);
function hourSelect(k, value) {
  return `<select data-k="${k}" aria-label="${k === "open" ? "Abre" : "Fecha"}">${HOUR_OPTS.map((h) => `<option value="${h}"${h === value ? " selected" : ""}>${k === "open" ? "Abre" : "Fecha"} ${String(h).padStart(2, "0")}h</option>`).join("")}</select>`;
}

function renderSettings() {
  // Uma parte com mudança ainda não gravada não é redesenhada: não apaga o que a pessoa acabou de mexer.
  // Cardápio
  if (!isDirty("cardapio")) $("menuList").innerHTML = settings.groups.map((g) => {
    const items = settings.menu.filter((m) => m.group === g.id);
    if (!items.length) return "";
    return `<div class="group-title">${esc(g.title)}</div>` + items.map((m) => `<div class="mrow${m.available ? "" : " off"}${m.combo ? " cb" : ""}" data-id="${m.id}">
      <img src="${esc(m.img)}" alt="">
      <div><b>${esc(m.cobertura)}</b>${m.super ? `<small class="cb-super">⚡ Super promocional · 1 por cliente</small>` : ""}<small>${m.combo ? esc(m.recheio) : `recheio de ${esc(m.recheio.toLowerCase())}`}</small>${m.combo && m.on && !m.available ? `<small class="cb-miss">Fora do site: falta um sabor do combo</small>` : ""}</div>
      ${m.combo ? `<div class="cb-price"><small>Preço real</small><b>${brl(m.price)}</b></div>` : `<div class="money"><span>R$</span><input data-k="price" inputmode="decimal" value="${esc(num(m.price))}" aria-label="Preço"></div>`}
      <div class="money promo${m.promo ? " on" : ""}"><span>R$</span><input data-k="promo" inputmode="decimal" value="${m.promo ? esc(num(m.promo)) : ""}" placeholder="Com desconto" aria-label="Preço com desconto"></div>
      <label class="avail"><span class="switch"><input type="checkbox" data-k="available" ${(m.combo ? m.on : m.available) ? "checked" : ""}><i></i></span><span class="lbl">${(m.combo ? m.on : m.available) ? "Tem" : "Esgotado"}</span></label>
      <button type="button" class="ghost-sm medit" data-edit="${m.id}" aria-label="Editar ${esc(m.cobertura)} com ${esc(m.recheio)}">✏️ Editar</button>
    </div>`).join("");
  }).join("");

  // Loja e contato
  if (!isDirty("loja")) { $("c-wa").value = settings.whatsapp; $("c-pix").value = settings.pixKey; $("c-notice").value = settings.notice; }

  // Taxas de entrega
  renderTaxas();

  // Entregadores
  if (!isDirty("entregadores")) $("drivers").innerHTML = (settings.drivers || []).map(driverRow).join("");

  // Horários
  if (!isDirty("horarios")) $("hours").innerHTML = [2, 3, 4, 5, 6, 0, 1].map((d) => {
    const h = settings.hours[d];
    return `<div class="hrow${h ? "" : " closed"}" data-day="${d}"><b>${DAY_NAMES[d]}</b>
      <label class="avail"><span class="switch"><input type="checkbox" data-k="on" ${h ? "checked" : ""}><i></i></span><span class="lbl">${h ? "Tem delivery" : "Sem delivery"}</span></label>
      ${hourSelect("open", h ? h[0] : 18)}${hourSelect("close", h ? h[1] : 22)}</div>`;
  }).join("");

  // Pix
  if (!isDirty("pix")) { $("c-pixmin").value = num(settings.pixOnlineMin); $("c-only").value = settings.onlineOnlyFrom ? num(settings.onlineOnlyFrom) : ""; }
  $("asaasState").className = `asaas ${pixOnline ? "on" : "off"}`;
  $("asaasState").innerHTML = pixOnline
    ? `<span class="big">✅</span><div><b>Asaas conectado</b><span>Pedidos com Pix pelo site geram QR Code e confirmam sozinhos.</span></div>`
    : `<span class="big">⏳</span><div><b>Asaas ainda não conectado</b><span>Enquanto isso, todos os pedidos são pagos na entrega. Os valores abaixo já ficam salvos.</span></div>`;

}

// ---------- adicionar e editar sabor ----------
const NEW_GROUP = "__nova";
let itemId = ""; let itemImg = ""; let itemPhoto = null; // itemPhoto: foto nova já cortada, em base64
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
function freeId(base, taken) {
  let id = base.slice(0, 50) || "sabor"; let n = 2;
  while (taken.includes(id)) id = `${base.slice(0, 50) || "sabor"}_${n++}`;
  return id;
}
function showPhoto(src) {
  $("itPreview").hidden = !src; if (src) $("itPreview").src = src; else $("itPreview").removeAttribute("src");
  $("itPhotoTxt").querySelector("b").textContent = src ? "📷 Trocar foto" : "📷 Escolher foto";
}
function openItemForm(m = null) {
  itemId = m?.id || ""; itemImg = m?.img || ""; itemPhoto = null;
  $("itemTitle").textContent = m ? "Editar sabor" : "Novo sabor";
  $("itSave").textContent = m ? "Salvar sabor" : "Adicionar ao cardápio"; $("itSave").disabled = false;
  $("itCob").value = m?.cobertura || ""; $("itRec").value = m?.recheio || ""; $("itPrice").value = m ? num(m.price) : ""; $("itPromo").value = m?.promo ? num(m.promo) : "";
  $("itGroup").innerHTML = settings.groups.filter((g) => g.id !== COMBO_GROUP.id).map((g) => `<option value="${esc(g.id)}">${esc(g.title)}</option>`).join("") + `<option value="${NEW_GROUP}">+ Nova categoria</option>`;
  $("itGroup").value = m?.group || settings.groups.find((g) => g.id !== COMBO_GROUP.id)?.id || NEW_GROUP;
  $("itNew").value = ""; $("itNewBox").hidden = $("itGroup").value !== NEW_GROUP;
  $("itAvail").checked = m ? m.available : true; $("itSuper").checked = Boolean(m?.super);
  $("itPhoto").value = ""; showPhoto(itemImg); $("itErr").textContent = "";
  $("itDel").hidden = !m; $("itDel").disabled = false; $("itDel").textContent = "Apagar este sabor"; delete $("itDel").dataset.sure;
  syncItem(); $("itemModal").hidden = false; $("itemForm").scrollTop = 0; $("itemForm").querySelector(".cb-side").scrollTop = 0;
}
// Sugestões de desconto: de 10 em 10 centavos no alfajor e de 50 em 50 nos valores maiores.
const tipsHtml = (real, now) => [10, 15, 20].map((pc) => { const step = real < 15 ? 10 : 50; return [pc, Math.floor((real * (100 - pc)) / step + 1e-6) * step / 100]; }).filter(([, v]) => v > 0 && v < real).map(([pc, v]) => `<button type="button" data-v="${v}"${v === now ? ' class="on"' : ""}>${pc}% a menos<b>${brl(v)}</b></button>`).join("");
function syncItem() {
  const price = parseNum($("itPrice").value); const promo = readPromo($("itPromo").value); const ok = promo > 0 && promo < price;
  $("itErr").textContent = ""; $("itTips").innerHTML = price > 0 ? tipsHtml(price, promo) : "";
  $("itReal").textContent = price > 0 ? brl(price) : "R$ 0,00"; $("itReal").classList.toggle("cut", ok); $("itNow").textContent = ok ? brl(promo) : "";
  $("itHow").textContent = ok ? ($("itSuper").checked ? "1 por cliente, na 1ª compra" : `desconto de ${brl(price - promo)}`) : "sem desconto";
}
$("itemForm").addEventListener("input", syncItem);
$("itTips").addEventListener("click", (e) => { const btn = e.target.closest("[data-v]"); if (btn) { $("itPromo").value = num(Number(btn.dataset.v)); syncItem(); } });
const closeItemForm = () => { $("itemModal").hidden = true; };
$("addItem").addEventListener("click", () => openItemForm());
$("menuList").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-edit]");
  // Leva o preço e o interruptor que já estavam mexidos na lista e ainda não foram salvos.
  if (!btn) return;
  try { const m = sectionBody("cardapio").menu.find((x) => x.id === btn.dataset.edit); (m.combo ? openCombo : openItemForm)(m); } catch (error) { toast(error.message, true); }
});
$("itemClose").addEventListener("click", closeItemForm);
$("itemModal").addEventListener("dblclick", (e) => { if (e.target === $("itemModal")) closeItemForm(); });
$("itGroup").addEventListener("change", () => { $("itNewBox").hidden = $("itGroup").value !== NEW_GROUP; if (!$("itNewBox").hidden) $("itNew").focus(); });

// Corta a foto em quadrado e diminui, para o cardápio abrir rápido no celular do cliente.
async function squarePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight); const size = Math.min(900, side);
    const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size); // PNG transparente ganha fundo branco
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally { URL.revokeObjectURL(url); }
}
$("itPhoto").addEventListener("change", async () => {
  const file = $("itPhoto").files[0];
  if (!file) return;
  try { itemPhoto = await squarePhoto(file); showPhoto(itemPhoto); $("itErr").textContent = ""; }
  catch { $("itErr").textContent = "Essa foto não abriu. Escolha outra, em JPG ou PNG."; }
});

// Só o que mudou em relação ao que está salvo.
function menuDiff(menu, groups = settings.groups) {
  const old = new Map(settings.menu.map((m) => [m.id, m])); const ids = new Set(menu.map((m) => m.id));
  const edit = {};
  for (const m of menu) {
    const o = old.get(m.id); if (!o) continue;
    const changed = Object.fromEntries(Object.entries(m).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(o[k])));
    if (Object.keys(changed).length) edit[m.id] = changed;
  }
  const add = menu.filter((m) => !old.has(m.id));
  return { edit, add, first: add.some((m) => m.combo), remove: [...old.keys()].filter((id) => !ids.has(id)), groups: groups.filter((g) => !settings.groups.some((x) => x.id === g.id)) };
}
async function saveMenu(menu, groups, done) {
  const data = await putConfig({ menuDiff: menuDiff(menu, groups) });
  settings = normalizeSettings(data.settings);
  clean("cardapio");
  renderSettings(); closeItemForm(); closeCombo(); toast(done);
}
$("itemForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = (msg, el) => { $("itErr").textContent = msg; if (el) $(el).focus(); };
  const cobertura = $("itCob").value.trim(); const recheio = $("itRec").value.trim(); const price = parseNum($("itPrice").value);
  const promo = readPromo($("itPromo").value); const groups = [...settings.groups];
  let menu;
  try { menu = sectionBody("cardapio").menu; } catch (error) { return err(error.message); }
  if (!cobertura) return err("Falta a cobertura.", "itCob");
  if (!recheio) return err("Falta o recheio.", "itRec");
  if (!(price > 0)) return err("Coloque o preço.", "itPrice");
  if (promo && promo >= price) return err("O preço com desconto precisa ser menor que o preço normal.", "itPromo");
  if ($("itSuper").checked && !promo) return err("Para a super promoção, coloque o preço com desconto.", "itPromo");
  if (!itemImg && !itemPhoto) return err("Escolha a foto do sabor.");
  if (menu.some((m) => !m.combo && m.id !== itemId && slug(`${m.cobertura} ${m.recheio}`) === slug(`${cobertura} ${recheio}`))) return err("Esse sabor já está no cardápio.", "itCob");
  if (!itemId && menu.length >= 100) return err("O cardápio já tem 100 sabores. Apague algum antes.");
  let group = $("itGroup").value;
  if (group === NEW_GROUP) {
    const title = $("itNew").value.trim();
    if (!title) return err("Falta o nome da categoria nova.", "itNew");
    if (slug(title) === COMBO_GROUP.id) return err("Para fazer combo, use o botão + Criar combo.", "itNew");
    const same = groups.find((g) => slug(g.title) === slug(title));
    if (!same && groups.length >= 20) return err("Já são 20 categorias. Use uma que existe.");
    group = same?.id || freeId(slug(title).slice(0, 36), groups.map((g) => g.id));
    if (!same) groups.push({ id: group, title, sub: "" });
  }
  const btn = $("itSave"); const label = btn.textContent; btn.disabled = true; btn.textContent = "Salvando…"; $("itErr").textContent = "";
  try {
    // A foto sobe uma vez só, mesmo se precisar tentar salvar de novo.
    if (itemPhoto) { itemImg = (await api("/api/foto", { method: "POST", body: JSON.stringify({ data: itemPhoto.split(",")[1] }) })).img; itemPhoto = null; }
    const next = { id: itemId || freeId(slug(`${cobertura} ${recheio}`), menu.map((m) => m.id)), group, cobertura, recheio, price, promo, img: itemImg, available: $("itAvail").checked, super: $("itSuper").checked };
    await saveMenu(itemId ? menu.map((m) => (m.id === itemId ? next : m)) : [...menu, next], groups, itemId ? "Sabor salvo ✓" : "Sabor adicionado ✓ Já aparece no site.");
  } catch (error) { err(error.message); }
  btn.disabled = false; btn.textContent = label;
});
$("itDel").addEventListener("click", async () => {
  const btn = $("itDel");
  const used = settings.menu.find((m) => m.combo?.some((p) => p.id === itemId));
  if (used) { $("itErr").textContent = `Esse sabor faz parte do ${used.cobertura}. Tire ele do combo antes de apagar.`; return; }
  if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.textContent = "Toque de novo para apagar de vez"; return; }
  btn.disabled = true;
  try { await saveMenu(sectionBody("cardapio").menu.filter((m) => m.id !== itemId), settings.groups, "Sabor apagado"); }
  catch (error) { $("itErr").textContent = error.message; btn.disabled = false; }
});

// ---------- combos ----------
let comboId = ""; let comboImg = ""; let comboAuto = true; let comboPhoto = null; let comboQty = {}; let comboFlavors = [];
const comboNow = () => Object.entries(comboQty).filter(([, n]) => n > 0).map(([id, qty]) => ({ id, qty }));
const comboReal = () => realPrice(comboNow(), (id) => comboFlavors.find((m) => m.id === id)?.price || 0);
function syncCombo() {
  $("cbErr").textContent = "";
  const units = comboNow().reduce((s, p) => s + p.qty, 0); const real = comboReal(); const price = readPromo($("cbPrice").value);
  const ok = price > 0 && price < real;
  $("cbReal").textContent = brl(real); $("cbReal").classList.toggle("cut", ok); $("cbNow").textContent = ok ? brl(price) : "";
  $("cbUnits").textContent = units ? `${units} alfajor${units === 1 ? "" : "es"}` : "nenhum sabor ainda";
  $("cbSave").textContent = ok ? `O cliente economiza ${brl(real - price)}` : "";
  $("cbPicked").innerHTML = comboNow().map((p) => { const f = comboFlavors.find((m) => m.id === p.id); return f ? `<button type="button" data-id="${f.id}" data-d="-1" aria-label="Tirar um ${esc(f.cobertura)} com ${esc(f.recheio)}"${f.available ? "" : ' class="out"'}>${p.qty}× ${esc(f.cobertura)} + ${esc(f.recheio)}${f.available ? "" : " (esgotado)"}<i>−</i></button>` : ""; }).join("");
  // Sugestões de preço, de 50 em 50 centavos.
  $("cbTips").innerHTML = units > 1 ? tipsHtml(real, price) : "";
}
function openCombo(m = null) {
  // Os preços valem como estão na lista, mesmo antes de salvar.
  comboFlavors = sectionBody("cardapio").menu.filter((x) => !x.combo);
  comboId = m?.id || ""; comboImg = m?.img || ""; comboPhoto = null; comboAuto = !m || Boolean(m.auto);
  comboQty = Object.fromEntries((m?.combo || []).map((p) => [p.id, p.qty]));
  $("comboTitle").textContent = m ? "Editar combo" : "Novo combo"; $("cbGo").textContent = m ? "Salvar combo" : "Colocar o combo no site"; $("cbGo").disabled = false;
  $("cbName").value = m?.cobertura || ""; $("cbPrice").value = m?.promo ? num(m.promo) : ""; $("cbAvail").checked = m ? m.on : true; $("cbSuper").checked = Boolean(m?.super);
  // Esgotado vai para o fim, em cinza, e não entra em combo (só sai, se já estava).
  $("cbList").innerHTML = [...comboFlavors].sort((x, y) => Number(y.available) - Number(x.available)).map((f) => { const name = `${esc(f.cobertura)} com ${esc(f.recheio)}`; return `<div class="cb-row${comboQty[f.id] ? " on" : ""}${f.available ? "" : " out"}" data-id="${f.id}">
    <button type="button" class="cb-tap" data-d="1" aria-label="Pôr um ${name}"${f.available ? "" : " disabled"}><img src="${esc(f.img)}" alt=""><span><b>${esc(f.cobertura)}</b><small>${esc(f.recheio)}</small><em>${f.available ? brl(f.price) : "Esgotado"}</em></span></button>
    <span class="cb-qty"><button type="button" data-d="-1" aria-label="Tirar um ${name}">−</button><i>${comboQty[f.id] || 0}</i><button type="button" data-d="1" aria-label="Pôr mais um ${name}"${f.available ? "" : " disabled"}>+</button></span></div>`; }).join("");
  $("cbPhoto").value = ""; comboPreview(comboImg); $("cbErr").textContent = "";
  $("cbDel").hidden = !m; $("cbDel").disabled = false; $("cbDel").textContent = "Apagar este combo"; delete $("cbDel").dataset.sure;
  syncCombo(); $("comboModal").hidden = false; $("comboForm").scrollTop = 0; $("cbList").scrollTop = 0;
}
function comboPreview(src) { $("cbPreview").hidden = !src; if (src) $("cbPreview").src = src; $("cbPhotoTxt").textContent = src ? "📷 Trocar foto" : "📷 Escolher foto (opcional)"; }
const closeCombo = () => { $("comboModal").hidden = true; };
$("addCombo").addEventListener("click", () => { try { openCombo(); } catch (error) { toast(error.message, true); } });
$("comboClose").addEventListener("click", closeCombo);
$("comboModal").addEventListener("dblclick", (e) => { if (e.target === $("comboModal")) closeCombo(); });
$("cbPrice").addEventListener("input", syncCombo);
$("cbName").addEventListener("input", () => { $("cbErr").textContent = ""; });
function stepCombo(id, d) {
  if (d > 0 && !comboFlavors.find((m) => m.id === id)?.available) return;
  comboQty[id] = Math.min(50, Math.max(0, (comboQty[id] || 0) + d));
  const card = $("cbList").querySelector(`[data-id="${id}"]`);
  card.querySelector("i").textContent = comboQty[id]; card.classList.toggle("on", comboQty[id] > 0); syncCombo();
}
$("cbList").addEventListener("click", (e) => { const btn = e.target.closest("[data-d]"); if (btn) stepCombo(btn.closest(".cb-row").dataset.id, Number(btn.dataset.d)); });
$("cbPicked").addEventListener("click", (e) => { const btn = e.target.closest("[data-id]"); if (btn) stepCombo(btn.dataset.id, -1); });
$("cbTips").addEventListener("click", (e) => { const btn = e.target.closest("[data-v]"); if (btn) { $("cbPrice").value = num(Number(btn.dataset.v)); syncCombo(); } });
$("cbPhoto").addEventListener("change", async () => {
  const file = $("cbPhoto").files[0]; if (!file) return;
  try { comboPhoto = await squarePhoto(file); comboAuto = false; comboPreview(comboPhoto); $("cbErr").textContent = ""; }
  catch { $("cbErr").textContent = "Essa foto não abriu. Escolha outra, em JPG ou PNG."; }
});
// Sem foto própria: junta as fotos de até 4 sabores do combo.
async function comboCollage(parts) {
  const imgs = await Promise.all(parts.slice(0, 4).map(async (p) => { const i = new Image(); i.src = comboFlavors.find((m) => m.id === p.id).img; await i.decode(); return i; }));
  const S = 900; const H = S / 2;
  const boxes = { 1: [[0, 0, S, S]], 2: [[0, 0, H, S], [H, 0, H, S]], 3: [[0, 0, H, S], [H, 0, H, H], [H, H, H, H]], 4: [[0, 0, H, H], [H, 0, H, H], [0, H, H, H], [H, H, H, H]] }[imgs.length];
  const canvas = document.createElement("canvas"); canvas.width = S; canvas.height = S; const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, S, S);
  imgs.forEach((img, i) => {
    const [x, y, w, h] = boxes[i]; const k = Math.max(w / img.naturalWidth, h / img.naturalHeight); const sw = w / k; const sh = h / k; const gap = imgs.length > 1 ? 4 : 0;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x + gap, y + gap, w - gap * 2, h - gap * 2);
  });
  return canvas.toDataURL("image/jpeg", 0.86);
}
$("comboForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = (msg, el) => { $("cbErr").textContent = msg; if (el) $(el).focus(); };
  const cobertura = $("cbName").value.trim(); const combo = comboNow(); const promo = readPromo($("cbPrice").value); const real = comboReal();
  let menu;
  try { menu = sectionBody("cardapio").menu; } catch (error) { return err(error.message); }
  if (!cobertura) return err("Falta o nome do combo.", "cbName");
  if (combo.reduce((s, p) => s + p.qty, 0) < 2) return err("Ponha pelo menos 2 alfajores no combo.");
  const out = combo.map((p) => comboFlavors.find((m) => m.id === p.id)).find((m) => m && !m.available);
  if (out && !comboId) return err(`${out.cobertura} com ${out.recheio} está esgotado. Tire do combo.`);
  if (!(promo > 0)) return err("Coloque o preço do combo.", "cbPrice");
  if (promo >= real) return err(`O preço do combo precisa ser menor que o preço real (${brl(real)}).`, "cbPrice");
  if (menu.some((m) => m.combo && m.id !== comboId && slug(m.cobertura) === slug(cobertura))) return err("Já existe um combo com esse nome.", "cbName");
  if (!comboId && menu.length >= 100) return err("O cardápio já tem 100 itens. Apague algum antes.");
  const groups = settings.groups.some((g) => g.id === COMBO_GROUP.id) ? settings.groups : [COMBO_GROUP, ...settings.groups];
  if (groups.length > 20) return err("Já são 20 categorias. Apague os sabores de alguma antes.");
  const btn = $("cbGo"); const label = btn.textContent; btn.disabled = true; btn.textContent = "Salvando…"; $("cbErr").textContent = "";
  try {
    // A montagem acompanha os sabores: refaz quando o combo muda.
    const before = menu.find((m) => m.id === comboId);
    if (!comboPhoto && comboAuto && (!comboImg || JSON.stringify(before?.combo) !== JSON.stringify(combo))) comboPhoto = await comboCollage(combo);
    if (comboPhoto) { comboImg = (await api("/api/foto", { method: "POST", body: JSON.stringify({ data: comboPhoto.split(",")[1] }) })).img; comboPhoto = null; }
    const on = $("cbAvail").checked;
    const next = { id: comboId || freeId(`c_${slug(cobertura)}`, menu.map((m) => m.id)), group: COMBO_GROUP.id, cobertura, recheio: "", price: real, promo, img: comboImg, auto: comboAuto, super: $("cbSuper").checked, combo, on, available: on };
    await saveMenu(comboId ? menu.map((m) => (m.id === comboId ? next : m)) : [next, ...menu], groups, comboId ? "Combo salvo ✓" : "Combo criado ✓ Já aparece no site.");
  } catch (error) { err(error.message); }
  btn.disabled = false; btn.textContent = label;
});
$("cbDel").addEventListener("click", async () => {
  const btn = $("cbDel");
  if (!btn.dataset.sure) { btn.dataset.sure = "1"; btn.textContent = "Toque de novo para apagar de vez"; return; }
  btn.disabled = true;
  try { await saveMenu(sectionBody("cardapio").menu.filter((m) => m.id !== comboId), settings.groups, "Combo apagado"); }
  catch (error) { $("cbErr").textContent = error.message; btn.disabled = false; }
});

// Atualiza rótulos dos interruptores na hora
document.addEventListener("change", (e) => {
  const sw = e.target.closest('.mrow [data-k="available"]');
  if (sw) {
    const row = sw.closest(".mrow");
    row.classList.toggle("off", !sw.checked);
    row.querySelector(".lbl").textContent = sw.checked ? "Tem" : "Esgotado";
  }
  const on = e.target.closest('.hrow [data-k="on"]');
  if (on) {
    const row = on.closest(".hrow");
    row.classList.toggle("closed", !on.checked);
    row.querySelector(".lbl").textContent = on.checked ? "Tem delivery" : "Sem delivery";
  }
});

// Vazio = sem desconto.
const readPromo = (v) => (String(v).trim() ? parseNum(v) || 0 : 0);
const realPrice = (combo, priceNow) => Math.round(combo.reduce((s, p) => s + priceNow(p.id) * p.qty, 0) * 100) / 100;
function sectionBody(section) {
  if (section === "cardapio") {
    const rowOf = (id) => document.querySelector(`.mrow[data-id="${id}"]`);
    // Preço do sabor como está na lista agora: o preço real do combo acompanha.
    const priceNow = (id) => { const el = rowOf(id)?.querySelector('[data-k="price"]'); return el ? parseNum(el.value) : settings.menu.find((m) => m.id === id)?.price || 0; };
    return {
      menu: settings.menu.map((m) => {
        const row = rowOf(m.id);
        if (!row) return m;
        const price = m.combo ? realPrice(m.combo, priceNow) : parseNum(row.querySelector('[data-k="price"]').value); const promo = readPromo(row.querySelector('[data-k="promo"]').value);
        if (!(price > 0)) throw new Error(`Coloque o preço de ${m.cobertura} com ${m.recheio}.`);
        if (promo && !(promo < price)) throw new Error(`${m.combo ? m.cobertura : `${m.cobertura} com ${m.recheio}`}: o preço com desconto precisa ser menor que ${brl(price)}.`);
        if (m.combo) { const on = row.querySelector('[data-k="available"]').checked; return { ...m, price, promo, on, available: on }; }
        return { ...m, price, promo, available: row.querySelector('[data-k="available"]').checked };
      }),
    };
  }
  if (section === "loja") {
    return {
      whatsapp: $("c-wa").value.replace(/\D/g, "").replace(/^(?!55)(\d{10,11})$/, "55$1"),
      pixKey: $("c-pix").value, notice: $("c-notice").value,
    };
  }
  if (section === "taxas") {
    // Lista vazia no banco volta para a lista padrão; para parar as entregas, o certo é inativar.
    if (!feeDraft.length) throw new Error("Deixe pelo menos um bairro na lista. Para parar as entregas, use Inativar todos.");
    const discOn = $("txDiscOn").checked;
    const feeDiscount = discOn ? parseNum($("txDisc").value) : 0;
    if (discOn && !(feeDiscount > 0 && feeDiscount <= 100)) throw new Error("Desconto na taxa: digite uma porcentagem de 1 a 100.");
    return {
      fees: feeDraft.map(({ bairro, fee, min, active }) => ({ bairro, fee, min, active })),
      freeDelivery: $("txFree").checked, firstOrderFree: $("txFirst").checked, feeDiscount,
      minOrder: parseNum($("c-min").value), defaultFee: parseNum($("c-fee").value), allowOtherBairro: $("c-other").checked,
    };
  }
  if (section === "horarios") {
    const hours = {};
    for (const row of document.querySelectorAll(".hrow")) {
      const on = row.querySelector('[data-k="on"]').checked;
      const o = Number(row.querySelector('[data-k="open"]').value); const c = Number(row.querySelector('[data-k="close"]').value);
      if (on && c <= o) throw new Error(`${DAY_NAMES[row.dataset.day]}: o horário de fechar precisa ser depois do de abrir.`);
      hours[row.dataset.day] = on ? [o, c] : null;
    }
    return { hours };
  }
  if (section === "entregadores") {
    const pins = new Set();
    const drivers = [...document.querySelectorAll("#drivers tr")].map((r) => ({
      id: r.dataset.id || "", name: r.querySelector('[data-k="name"]').value.trim(), pin: r.querySelector('[data-k="pin"]').value.replace(/\D/g, ""),
    })).filter((d) => d.name || d.pin);
    for (const d of drivers) {
      if (!d.name) throw new Error("Falta o nome de um entregador.");
      if (!/^\d{4,8}$/.test(d.pin)) throw new Error(`${d.name}: o PIN precisa ter de 4 a 8 números.`);
      if (pins.has(d.pin)) throw new Error(`O PIN ${d.pin} está repetido. Cada entregador precisa de um PIN diferente.`);
      pins.add(d.pin);
    }
    return { drivers };
  }
  if (section === "pix") return { pixOnlineMin: parseNum($("c-pixmin").value), onlineOnlyFrom: parseNum($("c-only").value) };
  return {};
}

// ---------- as taxas pagam a corrida? (km da loja até cada bairro × gasolina) ----------
const FRETE_TXT = { ruim: "Não paga a gasolina", apertada: "Apertada", boa: "Boa" };
let freteBusy = false;
function renderFrete() {
  const fr = settings.frete;
  if (document.activeElement !== $("frKml")) $("frKml").value = String(fr.kmPerLiter).replace(".", ",");
  if (document.activeElement !== $("frGas")) $("frGas").value = num(fr.gas);
  if (!freteBusy) $("frWhere").textContent = fr.store ? `📍 Loja marcada${fr.store.acc ? ` (precisão de ${fr.store.acc} m)` : ""}` : "Loja ainda sem localização.";
  $("frGo").textContent = fr.store ? "Marcar a loja de novo" : "Usar minha localização";
  const rows = settings.fees.map((f) => {
    const k = fr.km[bairroKey(f.bairro)];
    return { f, k, c: k ? compareFee(f.fee, k.km, fr) : null };
  });
  const rank = (r) => (!r.c ? 4 : !r.f.active ? 3 : { ruim: 0, apertada: 1, boa: 2 }[r.c.level]);
  rows.sort((a, b) => rank(a) - rank(b) || (a.c && b.c ? a.c.left - b.c.left : 0) || a.f.bairro.localeCompare(b.f.bairro, "pt-BR"));
  const some = rows.some((r) => r.c);
  $("frList").classList.toggle("hidden", !some && !fr.store);
  const n = (l) => rows.filter((r) => r.c && r.f.active && r.c.level === l).length;
  const miss = rows.filter((r) => !r.c).length;
  $("frSum").textContent = some ? `${n("boa")} boas · ${n("apertada")} apertadas · ${n("ruim")} não pagam a gasolina${miss ? ` · ${miss} sem km` : ""}` : "";
  $("frRows").innerHTML = rows.map(({ f, k, c }) => `<div class="fr-row ${c && f.active ? c.level : "sem"}">
    <b>${esc(f.bairro)}</b>
    <label class="fr-km"><input data-frkm="${esc(bairroKey(f.bairro))}" inputmode="decimal" value="${k ? String(k.km).replace(".", ",") : ""}" placeholder="km" aria-label="Distância até ${esc(f.bairro)} em km"><span>km</span></label>
    <span class="fr-n"><small>gasolina</small>${c ? brl(c.cost) : "–"}</span>
    <span class="fr-n"><small>taxa</small>${f.active ? brl(f.fee) : "–"}</span>
    <span class="fr-n"><small>sobra</small>${c && f.active ? brl(c.left).replace("R$ -", "−R$ ") : "–"}</span>
    <em>${!f.active ? "Desativado" : c ? FRETE_TXT[c.level] : "Digite o km"}</em></div>`).join("");
}
async function saveFrete(patch) {
  const data = await putConfig({ frete: { ...settings.frete, ...patch } });
  settings = normalizeSettings(data.settings); renderFrete();
}
async function measureFrete(store) {
  if (freteBusy) return;
  freteBusy = true; $("frGo").disabled = true; $("frPasteGo").disabled = true;
  const say = (t) => { $("frWhere").textContent = t; };
  let problem = "";
  try {
    // O que foi digitado à mão continua; só o que veio do mapa é medido de novo.
    const km = Object.fromEntries(Object.entries(settings.frete.km).filter(([, v]) => v.src === "mao"));
    await saveFrete({ store, km });
    const names = settings.fees.map((f) => f.bairro);
    const todo = names.filter((b) => !km[bairroKey(b)]);
    const found = [];
    for (let i = 0; i < todo.length; i += 1) {
      say(`Procurando os bairros no mapa: ${i + 1} de ${todo.length}. Deixe esta tela aberta.`);
      const t0 = Date.now();
      const { point } = await api("/api/distancias", { method: "POST", body: JSON.stringify({ action: "achar", bairro: todo[i], others: names }) });
      if (point) found.push({ bairro: todo[i], point });
      await new Promise((ok) => setTimeout(ok, Math.max(0, 1200 - (Date.now() - t0)))); // limite do mapa grátis
    }
    say("Medindo o caminho pelas ruas…");
    if (found.length) {
      const r = await api("/api/distancias", { method: "POST", body: JSON.stringify({ action: "medir", store, points: found.map((x) => x.point) }) });
      found.forEach((x, i) => { if (r.km[i]) km[bairroKey(x.bairro)] = { km: r.km[i], src: "mapa" }; });
    }
    await saveFrete({ store, km });
    toast(`Pronto: ${found.length} de ${todo.length} bairros achados no mapa`);
  } catch (error) { problem = error.message; toast(error.message, true); }
  freteBusy = false; $("frGo").disabled = false; $("frPasteGo").disabled = false; renderFrete();
  if (problem) say(problem);
}
$("frJump").addEventListener("click", () => $("frBox").scrollIntoView({ behavior: "smooth" }));
$("frGo").addEventListener("click", () => {
  if (!navigator.geolocation) { toast("Este aparelho não tem localização. Cole o ponto do Google Maps.", true); return; }
  $("frWhere").textContent = "Pegando a sua localização…";
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (coords.accuracy > 300) { $("frWhere").textContent = `Localização imprecisa (erro de ${Math.round(coords.accuracy)} m). Abra a Central no celular, dentro da loja, ou cole o ponto do Google Maps.`; return; }
    measureFrete({ lat: coords.latitude, lng: coords.longitude, acc: coords.accuracy });
  }, () => { $("frWhere").textContent = "Não deu para pegar a localização. Permita o acesso ou cole o ponto do Google Maps."; }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
});
$("frPasteGo").addEventListener("click", () => {
  const m = $("frPaste").value.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  const store = m && cleanLocation({ lat: m[1], lng: m[2] });
  if (!store) { toast("Cole os números do Google Maps, por exemplo: -5.14560, -38.09810", true); return; }
  measureFrete(store);
});
$("frBox").addEventListener("change", async (e) => {
  const key = e.target.dataset.frkm;
  if (!key && !["frKml", "frGas"].includes(e.target.id)) return;
  if (freteBusy) { toast("Espere terminar de medir.", true); renderFrete(); return; }
  const patch = { kmPerLiter: parseNum($("frKml").value), gas: parseNum($("frGas").value) };
  if (key) {
    const km = { ...settings.frete.km }; const v = parseNum(e.target.value);
    if (v > 0) km[key] = { km: v, src: "mao" }; else delete km[key];
    patch.km = km;
  }
  try { await saveFrete(patch); toast("Conta atualizada ✓"); } catch (error) { toast(error.message, true); }
});

// Cada mudança é gravada sozinha: na hora nos botões de ligar, e ao sair do campo (ou Enter) no que é digitado.
function commit(section) { clearTimeout(saveTimers[section]); delete saveTimers[section]; return (saving[section] = (saving[section] || Promise.resolve()).then(() => saveNow(section))); }
function touched(section, done = true) {
  revs[section] = (revs[section] || 0) + 1; dirty.set(section, done);
  const ok = $(`ok-${section}`); ok.classList.remove("bad"); ok.classList.add("pending"); ok.textContent = done ? "Salvando…" : "Digitando… aperte Enter para salvar";
  clearTimeout(saveTimers[section]); delete saveTimers[section];
  if (done) saveTimers[section] = setTimeout(() => commit(section), 350);
}
async function saveNow(section) {
  const ok = $(`ok-${section}`); const rev = revs[section];
  const bad = (msg) => { ok.textContent = msg; ok.classList.remove("pending"); ok.classList.add("bad"); };
  let body;
  try {
    body = sectionBody(section);
    if (section === "cardapio") body = { menuDiff: menuDiff(body.menu) };
  } catch (error) { dirty.set(section, false); bad(`Não salvou. ${error.message}`); return false; }
  try {
    const data = await putConfig(body);
    settings = normalizeSettings(data.settings);
    if (rev !== revs[section]) return true; // já mexeu de novo: a próxima gravação avisa
    clean(section); renderStore();
    if (section === "cardapio") syncMenuRows();
    if (section === "taxas") renderFrete();
    if (section === "entregadores") [...document.querySelectorAll("#drivers tr")].forEach((tr) => { const d = settings.drivers.find((x) => x.pin === tr.querySelector('[data-k="pin"]').value.replace(/\D/g, "")); if (d) tr.dataset.id = d.id; });
    ok.classList.remove("pending", "bad"); ok.textContent = `✓ Salvo às ${hhmm(Date.now())}`;
    return true;
  } catch (error) {
    dirty.set(section, false); bad(`Não salvou: ${error.message} Vou tentar de novo.`);
    if (secret && rev === revs[section]) { clearTimeout(saveTimers[section]); saveTimers[section] = setTimeout(() => commit(section), 5000); }
    return false;
  }
}
// Depois de gravar, acerta na lista o que depende de outro item (preço real e aviso do combo) sem tirar o cursor do lugar.
function syncMenuRows() {
  for (const m of settings.menu) {
    const row = document.querySelector(`.mrow[data-id="${m.id}"]`); if (!row) continue;
    row.classList.toggle("off", !m.available); row.querySelector(".money.promo").classList.toggle("on", m.promo > 0);
    if (!m.combo) continue;
    row.querySelector(".cb-price b").textContent = brl(m.price); row.querySelector(".cb-miss")?.remove();
    if (m.on && !m.available) row.children[1].insertAdjacentHTML("beforeend", `<small class="cb-miss">Fora do site: falta um sabor do combo</small>`);
  }
}
async function saveSection(section, btn) {
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Salvando…";
  if (await commit(section)) toast("Alterações salvas ✓"); else toast($(`ok-${section}`).textContent, true);
  btn.disabled = false; btn.textContent = label;
}
const AUTO = { "view-cardapio": "cardapio", "view-loja": "loja", "view-horarios": "horarios", "view-entregadores": "entregadores", "view-pix": "pix" };
const autoSection = (e) => AUTO[e.target.closest(".view")?.id];
document.addEventListener("input", (e) => { const s = autoSection(e); if (s && e.target.matches("input:not([type=checkbox])")) touched(s, false); });
document.addEventListener("change", (e) => { const s = autoSection(e); if (s) touched(s); });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".view input") && (autoSection(e) || e.target.dataset.txk)) e.target.blur(); });
// Atualizou ou fechou logo depois de mexer: manda o que falta antes de sair. Se estava no meio da digitação, pergunta.
const flush = () => { for (const s of Object.keys(saveTimers)) commit(s); };
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
window.addEventListener("beforeunload", (e) => {
  const risk = [...dirty.values()].includes(false) || (putting > 0 && Object.keys(saveTimers).length > 0);
  flush(); if (risk) { e.preventDefault(); e.returnValue = ""; }
});
// Digitou e voltou ao que era: o navegador não avisa mudança, então confere ao sair do campo.
document.addEventListener("focusout", (e) => {
  if (!e.target.matches?.(".view input")) return;
  const s = autoSection(e) || (e.target.closest("#view-taxas") && "taxas");
  if (s) setTimeout(() => { if (dirty.get(s) === false && !document.activeElement?.matches("#view-taxas input")) touched(s); });
});
// Voltou para a tela: pega o que foi mudado em outro aparelho.
async function refreshConfig() {
  const busy = dirty.size || Date.now() - loadedAt < 15000 || freteBusy || !$("itemModal").hidden || !$("comboModal").hidden || document.activeElement?.matches("input,select,textarea");
  if (!busy) await loadConfig().catch(() => {});
}

if (secret) start().catch(() => logout()); else $("login").classList.remove("hidden");

// Pedido do CHICABA: sem zoom de pinça, sem menu de segurar e sem copiar sem querer (campos de texto continuam normais).
{
  const editable = (t) => t && t.closest && t.closest("input, textarea, select, [contenteditable]");
  document.addEventListener("contextmenu", (e) => { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener("dragstart", (e) => { if (e.target.tagName === "IMG") e.preventDefault(); });
  document.addEventListener("copy", (e) => { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener("selectstart", (e) => { if (!editable(e.target)) e.preventDefault(); });
  ["gesturestart", "gesturechange"].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  // No mapa a pinça é do mapa (ele mesmo segura o zoom da página).
  document.addEventListener("touchmove", (e) => { if (e.touches.length > 1 && !e.target.closest?.(".leaflet-container")) e.preventDefault(); }, { passive: false });
}
