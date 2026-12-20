// Barra de abas "Liquid Glass" no padrão do UBA Controles (pílula de vidro com lupa).
// - Toque/clique numa aba sem opções: navega. Com opções ("subpastas"): abre o painel de vidro em cima dela.
// - Segurar e arrastar a lupa de lado: o painel acompanha a aba; subir o dedo até uma opção e soltar escolhe.
// - Com o painel aberto, um toque fora só fecha (camada transparente: nada embaixo é clicado).
const ICONS = {
  pedidos: '<path d="M6 3.5h12v17l-2.2-1.4-2 1.4-1.8-1.4-1.8 1.4-2-1.4L6 20.5z"/><path d="M9 8.5h6M9 12h6M9 15.5h3.5"/>',
  mapa: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  cardapio: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3.6"/><path d="M12 4.5v0M19.5 12h0"/>',
  loja: '<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 11.5V20h13v-8.5"/><path d="M10 20v-4.5h4V20"/>',
  entregadores: '<circle cx="6" cy="16.5" r="3"/><circle cx="18" cy="16.5" r="3"/><path d="M6 16.5h5l3-6h3.5l.5 6"/><path d="M13 7h2.5l1.5 3.5"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ""}</svg>`;
const vibrate = () => { try { navigator.vibrate?.(8); } catch { /* sem vibrar */ } };
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function mountTabbar(host, { tabs, active }) {
  const byKey = Object.fromEntries(tabs.map((t) => [t.key, t]));
  const bar = document.createElement("nav");
  bar.className = "ubt";
  bar.setAttribute("aria-label", "Navegação principal");
  bar.innerHTML = `<span class="ubt-lens" aria-hidden="true"><i class="ubt-lens-rim"></i></span>` + tabs.map((t) => {
    const sub = Boolean(t.items);
    return `<button type="button" class="ubt-item" data-k="${t.key}"${sub ? ' aria-haspopup="menu" aria-expanded="false"' : ""}>
      <span class="ubt-ic">${icon(t.icon || t.key)}</span><span class="ubt-tx"${t.short ? ` data-short="${t.short}"` : ""}>${t.label}</span>${sub ? '<i class="ubt-chev" aria-hidden="true"></i>' : ""}<b class="ubt-badge"></b></button>`;
  }).join("");
  host.append(bar);
  const lens = bar.querySelector(".ubt-lens");
  const items = () => [...bar.querySelectorAll(".ubt-item")];
  const button = (k) => bar.querySelector(`.ubt-item[data-k="${k}"]`);

  const sheet = document.createElement("div");
  sheet.className = "ubt-sheet"; sheet.setAttribute("role", "menu");
  const catcher = document.createElement("div");
  catcher.className = "ubt-catcher"; catcher.setAttribute("aria-hidden", "true");
  document.body.append(catcher, sheet);

  let open = null; // { key, btn, pinned }
  const kb = { on: false, i: 0, clicks: 0, timer: 0, swallowUntil: 0 }; // modo teclado WASD
  let gesture = null;
  let ignoreClickUntil = 0;
  let openTimer = 0; let closeTimer = 0;
  const L = { x: 0, w: 0, tx: 0, tw: 0, raf: 0, vel: 0, item: null, locked: false };

  // ---------- lupa ----------
  function geo(b) {
    const br = bar.getBoundingClientRect(); const r = b.getBoundingClientRect();
    return { x: r.left - br.left - bar.clientLeft, w: r.width };
  }
  function paint(x, w, sx = 1, sy = 1) {
    lens.style.width = `${w}px`;
    lens.style.transform = `translate3d(${x}px,0,0) scale(${sx},${sy})`;
  }
  function settle(instant) {
    if (gesture?.dragging) return;
    const b = open?.btn || (kb.on ? items()[kb.i] : null) || button(active());
    if (!b) { lens.style.opacity = "0"; return; }
    const g = geo(b);
    if (instant || reduced()) lens.classList.add("ubt-sem-anim");
    lens.style.opacity = "1";
    paint(g.x, g.w);
    if (instant || reduced()) { void lens.offsetWidth; lens.classList.remove("ubt-sem-anim"); }
  }
  function markActive(instant) {
    const k = active();
    items().forEach((b) => {
      const on = b.dataset.k === k;
      b.classList.toggle("is-active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    settle(instant);
  }

  // ---------- camada que segura o toque fora ----------
  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.(); };
  catcher.addEventListener("pointerdown", (e) => { swallow(e); catcher.dataset.pressed = "1"; closeSheet(); });
  const release = (e) => { swallow(e); setTimeout(() => { catcher.dataset.pressed = ""; if (!open) catcher.classList.remove("on"); }, 380); };
  catcher.addEventListener("pointerup", release);
  catcher.addEventListener("pointercancel", release);
  ["click", "mousedown", "mouseup", "contextmenu", "dblclick"].forEach((t) => catcher.addEventListener(t, swallow));
  catcher.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }, { passive: false });
  catcher.addEventListener("touchend", (e) => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }, { passive: false });
  catcher.addEventListener("wheel", () => { closeSheet(); catcher.classList.remove("on"); }, { passive: true });
  catcher.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && open && !open.pinned && !gesture) scheduleClose(); });

  // ---------- painel ----------
  function place(b) {
    const r = b.getBoundingClientRect(); const br = bar.getBoundingClientRect();
    const w = sheet.offsetWidth; const h = sheet.offsetHeight;
    const left = Math.max(10, Math.min(window.innerWidth - w - 10, r.left + r.width / 2 - w / 2));
    sheet.style.left = `${left}px`;
    sheet.style.top = `${Math.max(8, br.top - h - 10)}px`;
    sheet.style.setProperty("--ubt-ox", `${Math.max(22, Math.min(w - 22, r.left + r.width / 2 - left))}px`);
    sheet.style.setProperty("--ubt-neck", `${Math.max(36, Math.min(r.width - 10, w - 30))}px`);
  }
  function openSheet(k, b, focus) {
    const t = byKey[k]; if (!t?.items) return;
    clearTimeout(closeTimer); clearTimeout(openTimer);
    if (open?.key === k) return;
    const switching = Boolean(open) && sheet.classList.contains("is-open");
    if (open) { open.btn.classList.remove("is-open"); open.btn.setAttribute("aria-expanded", "false"); }
    sheet.innerHTML = t.items.map((it, i) => {
      const cur = it.current?.() ? " is-current" : "";
      const tag = typeof it.tag === "function" ? it.tag() : it.tag;
      return `<button type="button" class="ubt-opt${cur}" role="menuitem" tabindex="-1" data-i="${i}"><span class="ubt-l">${it.label}</span>${tag ? `<span class="ubt-tag">${tag}</span>` : ""}</button>`;
    }).join("");
    if (!switching) { sheet.style.transition = "none"; sheet.classList.remove("is-open", "ubt-troca"); }
    place(b);
    if (!switching) { void sheet.offsetWidth; sheet.style.transition = ""; } else { sheet.classList.remove("ubt-troca"); void sheet.offsetWidth; sheet.classList.add("ubt-troca"); }
    open = { key: k, btn: b, pinned: false };
    b.classList.add("is-open"); b.setAttribute("aria-expanded", "true");
    catcher.classList.add("on");
    const show = () => { if (open?.key !== k) return; sheet.classList.add("is-open"); if (focus) sheet.querySelector(".ubt-opt")?.focus(); };
    if (switching) show(); else requestAnimationFrame(show);
    if (!gesture?.dragging) settle(false);
  }
  function closeSheet(instant) {
    clearTimeout(closeTimer); clearTimeout(openTimer);
    sheet.classList.remove("is-open", "ubt-troca");
    sheet.querySelectorAll(".is-hot").forEach((o) => o.classList.remove("is-hot"));
    if (open) { open.btn.classList.remove("is-open"); open.btn.setAttribute("aria-expanded", "false"); }
    const had = Boolean(open);
    open = null;
    if (catcher.dataset.pressed !== "1") catcher.classList.remove("on");
    if (had && !instant) settle(false);
  }
  function scheduleClose() { clearTimeout(closeTimer); closeTimer = setTimeout(() => closeSheet(), 220); }
  function choose(i) {
    const t = open && byKey[open.key];
    closeSheet(true);
    catcher.dataset.pressed = ""; catcher.classList.remove("on");
    t?.items[i]?.run();
    setTimeout(() => markActive(false), 30);
  }
  function go(k) {
    const t = byKey[k]; if (!t) return;
    closeSheet(true);
    (t.items ? t.items[0].run : t.run)();
    setTimeout(() => markActive(false), 30);
  }
  function tap(k, b, mouse) {
    const t = byKey[k]; if (!t) return;
    if (!t.items) return go(k);
    if (open?.key === k) {
      if (mouse && !open.pinned) { open.pinned = true; return; }
      return closeSheet();
    }
    openSheet(k, b); if (open) open.pinned = true;
  }
  function optionAt(x, y) {
    if (!sheet.classList.contains("is-open")) return null;
    const pr = sheet.getBoundingClientRect();
    if (x < pr.left - 28 || x > pr.right + 28 || y < pr.top - 36 || y > pr.bottom + 4) return null;
    return optionByY(y, 8);
  }
  function optionByY(y, max = Infinity) {
    if (!sheet.classList.contains("is-open")) return null;
    let best = null; let d = Infinity;
    sheet.querySelectorAll(".ubt-opt").forEach((o) => {
      const r = o.getBoundingClientRect();
      const dd = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (dd < d) { d = dd; best = o; }
    });
    return d <= max ? best : null;
  }
  function hot(o, buzz) {
    const cur = sheet.querySelector(".ubt-opt.is-hot");
    if (cur === o) return;
    cur?.classList.remove("is-hot");
    if (o) { o.classList.add("is-hot"); if (buzz) vibrate(); }
  }
  sheet.addEventListener("click", (e) => {
    const o = e.target.closest(".ubt-opt"); if (!o) return;
    e.preventDefault(); e.stopPropagation(); choose(Number(o.dataset.i));
  });
  sheet.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") clearTimeout(closeTimer); });
  sheet.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !gesture && open && !open.pinned) scheduleClose(); });
  sheet.addEventListener("pointermove", (e) => { if (!gesture && e.pointerType === "mouse") hot(optionAt(e.clientX, e.clientY), false); });
  sheet.addEventListener("keydown", (e) => {
    const ops = [...sheet.querySelectorAll(".ubt-opt")]; const i = ops.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); ops[(i + (e.key === "ArrowDown" ? 1 : -1) + ops.length) % ops.length].focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { const b = open?.btn; closeSheet(); if (b && e.key === "Escape") { e.preventDefault(); b.focus(); } }
    else if ((e.key === "Enter" || e.key === " ") && i >= 0) { e.preventDefault(); choose(i); }
  });

  // ---------- arrastar a lupa ----------
  function itemAtX(cx) {
    let best = null; let d = Infinity;
    for (const b of items()) { const r = b.getBoundingClientRect(); const dd = Math.abs(cx - (r.left + r.width / 2)); if (dd < d) { d = dd; best = b; } }
    return best;
  }
  function lensOver(b) {
    if (L.item === b) return;
    L.item?.classList.remove("is-lensed");
    L.item = b;
    if (b) { b.classList.add("is-lensed"); vibrate(); }
  }
  function step() {
    if (!gesture?.dragging) return;
    const k = reduced() ? 1 : 0.32; const prev = L.x;
    L.x += (L.tx - L.x) * k; L.w += (L.tw - L.w) * (reduced() ? 1 : 0.3);
    L.vel = L.vel * 0.7 + (L.x - prev) * 0.3;
    const stretch = reduced() ? 1 : 1 + Math.min(Math.abs(L.vel) * 0.012, 0.16);
    paint(L.x - L.w / 2, L.w, 1.06 * stretch, 1.1 / Math.sqrt(stretch));
    L.raf = requestAnimationFrame(step);
  }
  function startDrag() {
    if (!gesture || gesture.dragging) return;
    gesture.dragging = true;
    clearTimeout(openTimer);
    bar.classList.add("ubt-arrastando"); lens.classList.add("ubt-drag"); lens.style.opacity = "1";
    const g = geo(gesture.b);
    L.x = L.tx = g.x + g.w / 2; L.w = L.tw = g.w; L.vel = 0;
    moveDrag(gesture.lx, gesture.ly);
    cancelAnimationFrame(L.raf); L.raf = requestAnimationFrame(step);
  }
  function moveDrag(x, y) {
    const br = bar.getBoundingClientRect();
    if (y < br.top - 6 && open) {
      const g = geo(open.btn); L.tx = g.x + g.w / 2; L.tw = g.w;
      lensOver(open.btn); hot(optionByY(y), true);
      return;
    }
    hot(null);
    const list = items(); const g0 = geo(list[0]); const gl = geo(list[list.length - 1]);
    L.tx = Math.max(g0.x + g0.w / 2, Math.min(gl.x + gl.w / 2, x - br.left - bar.clientLeft));
    const b = itemAtX(br.left + bar.clientLeft + L.tx);
    if (!b) return;
    L.tw = b.getBoundingClientRect().width;
    lensOver(b);
    const k = b.dataset.k;
    if (byKey[k].items) { if (open?.key !== k) openSheet(k, b); } else if (open) closeSheet(true);
  }
  function endDrag() {
    cancelAnimationFrame(L.raf);
    bar.classList.remove("ubt-arrastando"); lens.classList.remove("ubt-drag");
    L.item?.classList.remove("is-lensed");
    L.item = null;
  }

  bar.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const b = e.target.closest(".ubt-item") || itemAtX(e.clientX); if (!b) return;
    if (e.pointerType !== "mouse") e.preventDefault();
    clearTimeout(closeTimer);
    gesture = { id: e.pointerId, type: e.pointerType, b, k: b.dataset.k, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, dragging: false };
    try { bar.setPointerCapture(e.pointerId); } catch { /* ok */ }
    openTimer = setTimeout(() => { if (gesture?.b === b && !gesture.dragging) startDrag(); }, e.pointerType === "mouse" ? 280 : 170);
  });
  const onMove = (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    gesture.lx = e.clientX; gesture.ly = e.clientY;
    if (!gesture.dragging) { if (Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > 7) startDrag(); return; }
    moveDrag(e.clientX, e.clientY);
  };
  bar.addEventListener("pointermove", onMove);
  const onUp = (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    const g = gesture; clearTimeout(openTimer);
    try { bar.releasePointerCapture(e.pointerId); } catch { /* ok */ }
    ignoreClickUntil = performance.now() + 600;
    if (!g.dragging) { gesture = null; tap(g.k, g.b, g.type === "mouse"); return; }
    const br = bar.getBoundingClientRect();
    const panelMode = open && e.clientY < br.top - 6;
    const o = panelMode ? sheet.querySelector(".ubt-opt.is-hot") || optionByY(e.clientY) : optionAt(e.clientX, e.clientY);
    const item = L.item;
    gesture = null; endDrag();
    if (o) { choose(Number(o.dataset.i)); return; }
    if (e.clientY >= br.top - 10 && item) {
      const k = item.dataset.k;
      if (byKey[k].items) { if (open?.key !== k) openSheet(k, item); if (open) open.pinned = true; hot(null); settle(false); } else go(k);
      return;
    }
    if (open) { open.pinned = true; hot(null); }
    settle(false);
  };
  bar.addEventListener("pointerup", onUp);
  const outside = (e) => e.target !== bar && !bar.contains(e.target);
  document.addEventListener("pointermove", (e) => { if (gesture && outside(e)) onMove(e); }, true);
  document.addEventListener("pointerup", (e) => { if (gesture && outside(e)) onUp(e); }, true);
  const cancel = (e) => {
    if (!gesture || e.pointerId !== gesture.id) return;
    const g = gesture; gesture = null; clearTimeout(openTimer);
    if (g.dragging) endDrag();
    hot(null); settle(false);
  };
  bar.addEventListener("pointercancel", cancel);
  document.addEventListener("pointercancel", cancel, true);
  document.addEventListener("touchmove", (e) => { if (gesture && e.cancelable) e.preventDefault(); }, { passive: false, capture: true });
  bar.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  bar.addEventListener("contextmenu", (e) => e.preventDefault());

  // Mouse: passar por cima abre o painel (fecha ao sair, a não ser que tenha clicado).
  bar.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" || gesture) return;
    const b = e.target.closest(".ubt-item"); if (!b) return;
    clearTimeout(closeTimer); clearTimeout(openTimer);
    const k = b.dataset.k;
    if (byKey[k].items) { if (open?.key !== k) openTimer = setTimeout(() => openSheet(k, b), open ? 0 : 120); }
    else if (open && !open.pinned) scheduleClose();
  });
  bar.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !gesture) { clearTimeout(openTimer); if (open && !open.pinned) scheduleClose(); } });
  // Cliques de verdade são tratados no pointerup; aqui só Enter/Espaço do teclado.
  bar.addEventListener("click", (e) => {
    const b = e.target.closest(".ubt-item"); if (!b) return;
    e.preventDefault();
    if (e.detail !== 0 || performance.now() < ignoreClickUntil) return;
    const k = b.dataset.k;
    if (byKey[k].items) { openSheet(k, b, true); if (open) open.pinned = true; } else go(k);
  });
  bar.addEventListener("keydown", (e) => {
    const b = e.target.closest(".ubt-item"); if (!b) return;
    const list = items(); const i = list.indexOf(b);
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); closeSheet(); list[(i + (e.key === "ArrowRight" ? 1 : -1) + list.length) % list.length].focus(); }
    else if (byKey[b.dataset.k].items && e.key === "ArrowUp") { e.preventDefault(); openSheet(b.dataset.k, b, true); if (open) open.pinned = true; }
    else if (e.key === "Escape") closeSheet();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open && !sheet.contains(e.target)) closeSheet(); });

  // ---------- teclado WASD (sem nada selecionado na tela) ----------
  // A/D andam com a lupa, W abre a subpasta e sobe nas opções, S desce/fecha.
  // 2 cliques do mouse (ou Enter) escolhem; 1 clique só sai do modo e não clica em nada.
  const hint = document.createElement("div");
  hint.className = "ubt-hint"; hint.setAttribute("aria-hidden", "true");
  hint.innerHTML = "<b>A</b><b>D</b> anda · <b>W</b> sobe · <b>S</b> desce · <b>2 cliques</b> escolhe · 1 clique sai";
  document.body.append(hint);
  const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  const blocked = () => !bar.isConnected || !bar.getClientRects().length || document.querySelector(".modal");
  function kbShow() {
    items().forEach((b, j) => b.classList.toggle("is-lensed", kb.on && j === kb.i));
    bar.classList.toggle("ubt-kbd", kb.on);
    hint.classList.toggle("on", kb.on);
    if (kb.on) { const br = bar.getBoundingClientRect(); hint.style.left = `${br.left + br.width / 2}px`; hint.style.top = `${br.top - 12}px`; }
    settle(false);
  }
  function kbStart() {
    if (kb.on) return;
    const list = items(); const cur = list.indexOf(open?.btn || button(active()));
    kb.on = true; kb.i = cur >= 0 ? cur : 0;
  }
  function kbStop() {
    if (!kb.on) return;
    kb.on = false; clearTimeout(kb.timer); kb.clicks = 0;
    closeSheet(true); catcher.dataset.pressed = ""; catcher.classList.remove("on");
    kbShow();
  }
  function kbOpts() { return [...sheet.querySelectorAll(".ubt-opt")]; }
  function kbPick() {
    const o = open && sheet.querySelector(".ubt-opt.is-hot");
    const b = items()[kb.i];
    kb.on = false; clearTimeout(kb.timer); kb.clicks = 0;
    if (o) choose(Number(o.dataset.i)); else if (b) go(b.dataset.k);
    kbShow();
  }
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || typing(document.activeElement) || blocked()) return;
    const key = e.key.toLowerCase();
    if (kb.on && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); kbPick(); return; }
    if (kb.on && e.key === "Escape") { kbStop(); return; }
    if (!["w", "a", "s", "d"].includes(key)) return;
    e.preventDefault();
    const fresh = !kb.on; kbStart();
    const list = items(); const b = () => list[kb.i];
    if (key === "a" || key === "d") {
      if (!fresh) kb.i = (kb.i + (key === "d" ? 1 : -1) + list.length) % list.length;
      if (open) closeSheet(true);
      vibrate();
    } else if (key === "w") {
      const t = byKey[b().dataset.k];
      if (t.items) {
        if (open?.key !== t.key) { openSheet(t.key, b()); if (open) open.pinned = true; const ops = kbOpts(); hot(ops[ops.length - 1]); }
        else { const ops = kbOpts(); const i = ops.findIndex((o) => o.classList.contains("is-hot")); hot(ops[Math.max(0, (i < 0 ? ops.length : i) - 1)]); }
      }
    } else if (key === "s") {
      if (open) {
        const ops = kbOpts(); const i = ops.findIndex((o) => o.classList.contains("is-hot"));
        if (i < 0 || i >= ops.length - 1) closeSheet(true); else hot(ops[i + 1]);
      }
    }
    kbShow();
  });
  // Cliques do mouse no modo teclado: 1 clique sai, 2 cliques seguidos escolhem. Nada embaixo é clicado.
  const kbSwallow = (e) => { if (kb.on || performance.now() < kb.swallowUntil) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.(); return true; } return false; };
  document.addEventListener("pointerdown", (e) => {
    if (!kb.on || e.button !== 0) return;
    kbSwallow(e); kb.swallowUntil = performance.now() + 450;
    kb.clicks += 1; clearTimeout(kb.timer);
    if (kb.clicks >= 2) { kbPick(); return; }
    kb.timer = setTimeout(() => { kb.clicks = 0; kbStop(); }, 320);
  }, true);
  ["pointerup", "mousedown", "mouseup", "click", "dblclick"].forEach((t) => document.addEventListener(t, kbSwallow, true));
  window.addEventListener("blur", kbStop);

  let rz = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(rz);
    rz = requestAnimationFrame(() => { if (open) place(open.btn); markActive(true); if (kb.on) kbShow(); });
  }, { passive: true });
  document.fonts?.ready.then(() => markActive(true));
  markActive(true);

  return {
    refresh: (instant) => markActive(instant),
    badge(k, text) {
      const el = button(k)?.querySelector(".ubt-badge"); if (!el) return;
      el.textContent = text || ""; el.classList.toggle("show", Boolean(text));
    },
    close: () => closeSheet(true),
  };
}
