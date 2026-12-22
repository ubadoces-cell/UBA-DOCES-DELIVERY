// Música do pedido novo: toca sem parar até stop(). Feita na hora pelo navegador, sem arquivo de áudio.
const BPM = 132;
const STEP = 60 / BPM / 2; // meia batida
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
// Notas MIDI, 32 passos (4 compassos): melodia alegre em Dó, com baixo e chocalho.
const LEAD = [76, 0, 79, 0, 84, 0, 79, 76, 77, 0, 81, 0, 84, 0, 81, 77, 79, 0, 83, 0, 86, 0, 83, 79, 84, 83, 84, 88, 84, 0, 0, 0];
const BASS = [48, 0, 0, 55, 48, 0, 55, 0, 53, 0, 0, 60, 53, 0, 60, 0, 55, 0, 0, 62, 55, 0, 62, 0, 48, 0, 55, 0, 60, 0, 0, 0];

export function scheduleStep(ctx, out, i, t, noise) {
  const k = i % LEAD.length;
  const tone = (n, type, vol, len) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.value = hz(n);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
  };
  if (LEAD[k]) { tone(LEAD[k], "triangle", 0.42, 0.34); tone(LEAD[k] + 12, "sine", 0.13, 0.2); }
  if (BASS[k]) tone(BASS[k], "sine", 0.34, 0.3);
  if (noise) {
    const s = ctx.createBufferSource(); const g = ctx.createGain(); const f = ctx.createBiquadFilter();
    s.buffer = noise; f.type = "highpass"; f.frequency.value = 6000;
    g.gain.setValueAtTime(k % 4 === 2 ? 0.16 : 0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + 0.08);
  }
}
export function makeNoise(ctx) {
  const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.1), ctx.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i += 1) d[i] = Math.random() * 2 - 1;
  return b;
}

export function createRinger() {
  let timer = null; let out = null; let ctx = null; let step = 0; let next = 0; let noise = null;
  function fill() {
    if (!ctx || ctx.state !== "running") return;
    // Aba no fundo só acorda 1 vez por segundo: por isso deixa 2,5 s de música já marcados.
    if (next < ctx.currentTime) next = ctx.currentTime + 0.06;
    while (next < ctx.currentTime + 2.5) { scheduleStep(ctx, out, step, next, noise); step += 1; next += STEP; }
  }
  return {
    get on() { return timer !== null; },
    start(context) {
      if (timer !== null) return;
      ctx = context; noise = noise || makeNoise(ctx); step = 0; next = 0;
      out = ctx.createGain(); out.gain.value = 0.9; out.connect(ctx.destination);
      fill(); timer = setInterval(fill, 400);
    },
    stop() {
      if (timer === null) return;
      clearInterval(timer); timer = null;
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      const old = out; setTimeout(() => old.disconnect(), 200); // corta também as notas já marcadas
    },
  };
}
