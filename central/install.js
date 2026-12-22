// Instalar a Central como aplicativo. Só abre quando a pessoa toca no botão amarelo: nada de aviso automático.
const $ = (id) => document.getElementById(id);
let installEvt = null;
const UA = navigator.userAgent;
export const isIOS = /iPhone|iPad|iPod/i.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const iosSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|Instagram|FBAN|FBAV|WhatsApp|Line\//i.test(UA);
export const installed = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; syncInstall(); });
window.addEventListener("appinstalled", () => { installEvt = null; closeInstall(); syncInstall(); });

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


export function syncInstall() {
  $("instTop").hidden = installed();
}
export function openInstall() {
  if (installed()) return;
  $("instIos").hidden = !iosSafari;
  $("instIosOther").hidden = !(isIOS && !iosSafari);
  $("instOther").hidden = isIOS;
  $("instModal").hidden = false;
  if (iosSafari) mgPlay(0);
}
function closeInstall() { $("instModal").hidden = true; mgStop(); }
$("instTop").addEventListener("click", async () => {
  if (!installEvt) { openInstall(); return; }
  const evt = installEvt; installEvt = null;
  evt.prompt();
  await evt.userChoice.catch(() => {});
  syncInstall();
});
$("instClose").addEventListener("click", closeInstall);
// Regra do CHICABA: um clique fora não fecha; dois cliques rápidos fora fecham.
$("instModal").addEventListener("dblclick", (e) => { if (e.target === $("instModal")) closeInstall(); });
syncInstall();
