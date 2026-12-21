// UBA Entregador: app do motoboy. Tudo passa pela API da Central (/api/driver).
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const brl = (n) => `R$ ${Number(n || 0).toFixed(2).replace(".", ",")}`;
const KEY = "uba-entregador";
const SOUND_KEY = "uba-entregador-som";
const CREDIT_MAX = 50; // troco máximo que pode virar crédito
const STATUS = { confirmado: "Confirmado", preparando: "Separando", saiu: "Em rota" };

let auth = load();
let data = { mine: [], available: [] };
let tab = "mine";
let openId = null;
let known = null;
let soundWanted = localStorage.getItem(SOUND_KEY) === "1";
let audio = null;
let timer = null;
let pixTimer = null;

function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } }
function toast(msg, bad = false) {
  const t = $("toast"); t.textContent = msg; t.classList.toggle("bad", bad); t.classList.remove("hidden");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add("hidden"), 2800);
}

async function api(method, body) {
  const r = await fetch("/api/driver", {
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
  localStorage.removeItem(KEY); auth = null; known = null;
  clearInterval(timer); clearInterval(pixTimer); closeSheet();
  ["home", "detail"].forEach((id) => $(id).classList.add("hidden"));
  $("login").classList.remove("hidden");
  $("loginErr").textContent = msg || "";
  renderDots();
}
$("logout").addEventListener("click", () => {
  if (!confirm("Sair do app?")) return;
  // Some do mapa da Central na hora.
  api("PATCH", { action: "localDesligar" }).catch(() => {});
  logout();
});

// ---------- som ----------
function unlockAudio() {
  try { audio = audio || new AudioContext(); audio.resume(); } catch { /* sem áudio */ }
}
function beep(notes = [784, 1047, 1319]) {
  if (!audio) return;
  const t = audio.currentTime;
  notes.forEach((f, i) => {
    const o = audio.createOscillator(); const g = audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + i * 0.22); g.gain.exponentialRampToValueAtTime(0.5, t + i * 0.22 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2);
    o.connect(g).connect(audio.destination); o.start(t + i * 0.22); o.stop(t + i * 0.22 + 0.22);
  });
}
function syncSound() { $("soundBar").classList.toggle("hidden", Boolean(soundWanted && audio)); }
$("soundOn").addEventListener("click", () => {
  unlockAudio(); soundWanted = true; localStorage.setItem(SOUND_KEY, "1"); beep(); syncSound();
});
document.addEventListener("pointerdown", () => { if (soundWanted && !audio) { unlockAudio(); syncSound(); } }, { once: true });

// ---------- lista ----------
async function start() {
  $("login").classList.add("hidden");
  $("home").classList.remove("hidden");
  $("meName").textContent = auth.driver?.name || "Entregador";
  syncSound();
  geoStart();
  await refresh();
  clearInterval(timer);
  timer = setInterval(refresh, 15000);
}

async function refresh() {
  try {
    data = await api("GET");
    const ids = new Set(data.mine.map((o) => o.id));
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
    if (openId) {
      const o = find(openId);
      if (o) renderDetail(o); else closeDetail();
    }
  } catch (error) {
    if (auth) $("updated").textContent = `⚠️ ${error.message}`;
  }
}

function find(id) { return [...data.mine, ...data.available].find((o) => o.id === id); }
function itemsCount(o) { return o.items.reduce((s, i) => s + i.qty, 0); }

function renderList() {
  $("cMine").textContent = data.mine.length;
  $("cAvail").textContent = data.available.length;
  document.querySelectorAll("[data-tab]").forEach((b) => {
    b.classList.toggle("on", b.dataset.tab === tab); b.setAttribute("aria-selected", String(b.dataset.tab === tab));
  });
  const list = tab === "mine" ? data.mine : data.available;
  if (!list.length) {
    $("list").innerHTML = tab === "mine"
      ? `<div class="empty"><img src="/assets/img/mascote-app.png" alt=""><b>Nenhuma entrega com você</b>Quando a Central mandar uma entrega, ela aparece aqui e o celular apita.${data.available.length ? `<br><br><button class="btn line" data-tab="available">Ver ${data.available.length} disponíve${data.available.length === 1 ? "l" : "is"}</button>` : ""}</div>`
      : `<div class="empty"><b>Nada disponível agora</b>Pedidos sendo separados sem entregador aparecem aqui.</div>`;
    return;
  }
  $("list").innerHTML = list.map((o) => card(o, tab === "available")).join("");
}

function card(o, available) {
  const c = o.customer;
  return `<article class="job" data-open="${o.id}" role="button" tabindex="0" aria-label="Abrir pedido ${o.id}">
    <div class="top"><span class="id">#${o.id}</span><span class="st ${o.status}">${STATUS[o.status] || o.status}</span></div>
    <h3>${esc(c.bairro)}</h3>
    <div class="addr">${esc(c.street)}, ${esc(c.number)}${c.complement ? ` · ${esc(c.complement)}` : ""}</div>
    <div class="meta">${esc(c.name)} · ${itemsCount(o)} alfajor${itemsCount(o) === 1 ? "" : "es"} · ${brl(o.total)}</div>
    <div class="collect ${o.collect.kind === "pago" ? "pago" : ""}">${esc(o.collect.text)}</div>
    ${available ? `<button class="btn take" data-take="${o.id}">Pegar esta entrega</button>` : ""}
  </article>`;
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tab]");
  if (t) { tab = t.dataset.tab; renderList(); window.scrollTo(0, 0); return; }
  const take = e.target.closest("[data-take]");
  if (take) { e.stopPropagation(); return pegar(Number(take.dataset.take), take); }
  const open = e.target.closest("[data-open]");
  if (open) { openDetail(Number(open.dataset.open)); return; }
});
document.addEventListener("keydown", (e) => {
  const open = e.target.closest?.("[data-open]");
  if (open && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openDetail(Number(open.dataset.open)); }
});

async function pegar(id, btn) {
  btn.disabled = true; btn.textContent = "Pegando…";
  try {
    await api("PATCH", { id, action: "pegar" });
    toast(`#${id} é seu 🏍️`);
    tab = "mine"; await refresh(); openDetail(id);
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
  $("detail").innerHTML = `
    <header class="dhdr"><button class="back" id="back" aria-label="Voltar">←</button><b>Pedido #${o.id}</b><span class="st ${o.status}">${STATUS[o.status] || o.status}</span></header>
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
      <div class="collect ${o.collect.kind === "pago" ? "pago" : ""}" style="margin:0;font-size:17px">${esc(o.collect.text)}</div>
      <div class="box">
        <p class="label">Levar</p>
        <ul class="items">${o.items.map((i) => `<li><b>${i.qty}x</b>${esc(i.name)}</li>`).join("")}</ul>
        ${o.notes ? `<div class="note">📝 ${esc(o.notes)}</div>` : ""}
        ${o.promo ? `<div class="promo-tag">🎁 ${esc(o.promo)}</div>` : ""}
        ${o.creditUsed ? `<div class="promo-tag">💰 Crédito do troco usado: −${brl(o.creditUsed)}</div>` : ""}
        <div class="sum"><span>Total do pedido</span><b>${brl(o.total)}</b></div>
      </div>
      ${!mine ? `<button class="btn" data-take="${o.id}">Pegar esta entrega</button>`
        : o.status !== "saiu" ? `<button class="btn" id="go">🏍️ Saí para entrega</button><button class="btn line" id="finish">Já entreguei</button>`
        : `<button class="btn ok" id="finish">${o.collect.kind === "pago" ? "Entregue ✓" : "Cobrar e finalizar"}</button>`}
    </div>`;
  $("back").onclick = closeDetail;
  if ($("go")) $("go").onclick = () => saiu(o.id);
  if ($("finish")) $("finish").onclick = () => openCollect(o);
}

async function saiu(id) {
  $("go").disabled = true;
  try {
    await api("PATCH", { id, action: "saiu" });
    toast("Boa entrega! 🏍️"); await refresh();
  } catch (error) { toast(error.message, true); $("go").disabled = false; }
}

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
  const head = `<h3 id="sheetTitle">Cobrar no Pix</h3><div class="big-amount">${brl(o.total)}</div>`;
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
      ${otherMethods("pix")}
      <button class="link" id="cancel">Voltar</button>`;
    bindMethods(o);
    $("cancel").onclick = closeSheet;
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
    <p class="hint">Peça para o cliente fazer o Pix para a chave da UBA${data.storePixKey ? `:<br><b style="font-size:18px;color:var(--text)">${esc(data.storePixKey)}</b>` : "."}<br>Confira o comprovante antes de confirmar.</p>
    ${data.storePixKey ? `<button class="btn line" id="copy">Copiar chave Pix</button>` : ""}
    <button class="btn ok" id="done">Cliente pagou no Pix · Entregue ✓</button>
    ${switched ? "" : otherMethods("pix")}
    <button class="link" id="cancel">Voltar</button>`;
  if (!switched) bindMethods(o);
  if ($("copy")) $("copy").onclick = async () => { try { await navigator.clipboard.writeText(data.storePixKey); toast("Chave copiada"); } catch { toast(data.storePixKey); } };
  $("done").onclick = () => finish(o, { method: "pix", amount: o.total });
  $("cancel").onclick = closeSheet;
}

function renderCash(o, method) {
  clearInterval(pixTimer);
  const p = o.payment || {};
  const changeFor = method === "dinheiro" && p.method === "dinheiro" && p.changeFor ? p.changeFor : o.total;
  const pixChange = method === "dinheiro" && p.method === "dinheiro" && p.changeVia === "pix" && p.change;
  $("sheetIn").innerHTML = method === "cartao"
    ? `<h3 id="sheetTitle">Cobrar no cartão</h3><div class="big-amount">${brl(o.total)}</div>
      <p class="hint">Passe ${brl(o.total)} na maquininha e espere aprovar.</p>
      <button class="btn ok" id="done">Cartão aprovado · Entregue ✓</button>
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
      <button class="btn ok" id="done">Recebi · Entregue ✓</button>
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
      $("done").textContent = creditOut > 0 ? `Recebi · ${brl(creditOut)} de crédito · Entregue ✓` : "Recebi · Entregue ✓";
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

async function finish(o, collected, changeCredit = 0) {
  const btn = $("done");
  btn.disabled = true; btn.textContent = "Finalizando…";
  try {
    await api("PATCH", { id: o.id, action: "entregue", collected, ...(changeCredit > 0 ? { changeCredit } : {}) });
    closeSheet();
    beep([1319, 1568]);
    toast(changeCredit > 0 ? `#${o.id} entregue ✓ ${brl(changeCredit)} ficou de crédito do cliente 💰` : `#${o.id} entregue ✓ Valeu!`);
    openId = null;
    await refresh();
    closeDetail();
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

function geoStart() {
  if (geoWatch !== null) return;
  if (!("geolocation" in navigator)) { geoShow("unsupported"); return; }
  geoShow("asking");
  geoWatch = navigator.geolocation.watchPosition((p) => {
    geoLast = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
    geoSend(false);
  }, (err) => {
    if (err.code === 1) { geoStop(); geoShow("denied"); }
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
    geoShow("on");
  } catch { /* tenta de novo no próximo */ } finally { geoSending = false; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && auth?.token) geoSend(true); });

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
