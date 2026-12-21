// 音效和背景音乐：全部用 WebAudio 实时合成，不需要音频文件
let ctx = null, master, sfxBus, musBus, noiseBuf;
let vol = { sfx: 0.8, music: 0.45 };
const last = {};

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    musBus = ctx.createGain(); musBus.connect(master);
    setVol(vol.sfx, vol.music);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  resumeMusic();
}
export function suspend(on) {
  if (!ctx) return;
  if (on) ctx.suspend().catch(() => {}); else ctx.resume().catch(() => {});
}
export function setVol(s, m) {
  vol = { sfx: s, music: m };
  if (!ctx) return;
  sfxBus.gain.value = s * 0.9;
  musBus.gain.value = m * 0.55;
}

/* ---------- 基础发声 ---------- */
function env(g, t, a, peak, dec) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
}
function tone({ type = "sine", f0 = 440, f1 = f0, dur = 0.15, peak = 0.3, a = 0.004, t = 0, bus = sfxBus, q, filt }) {
  const now = ctx.currentTime + t;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, now);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
  env(g, now, a, peak, dur);
  let node = o;
  if (filt) { const f = ctx.createBiquadFilter(); f.type = filt; f.frequency.value = q || 1200; node.connect(f); node = f; }
  node.connect(g).connect(bus);
  o.start(now); o.stop(now + a + dur + 0.05);
}
function noise({ dur = 0.2, peak = 0.3, type = "lowpass", f0 = 2000, f1 = f0, q = 0.8, a = 0.002, t = 0, bus = sfxBus }) {
  const now = ctx.currentTime + t;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, now);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), now + dur);
  const g = ctx.createGain(); env(g, now, a, peak, dur);
  s.connect(f).connect(g).connect(bus);
  s.start(now, Math.random() * 0.5); s.stop(now + a + dur + 0.05);
}

const SFX = {
  pistol: () => { tone({ type: "square", f0: 900, f1: 180, dur: 0.08, peak: 0.12 }); noise({ dur: 0.06, peak: 0.18, f0: 3000, f1: 600 }); },
  smg: () => { tone({ type: "square", f0: 1100, f1: 300, dur: 0.05, peak: 0.08 }); noise({ dur: 0.04, peak: 0.12, f0: 4000, f1: 900 }); },
  shotgun: () => { noise({ dur: 0.28, peak: 0.42, f0: 2600, f1: 200 }); tone({ type: "sine", f0: 160, f1: 50, dur: 0.2, peak: 0.35 }); },
  rifle: () => { tone({ type: "sawtooth", f0: 520, f1: 120, dur: 0.08, peak: 0.1 }); noise({ dur: 0.09, peak: 0.22, f0: 3200, f1: 500 }); },
  sniper: () => { noise({ dur: 0.45, peak: 0.45, f0: 5000, f1: 150 }); tone({ type: "sine", f0: 120, f1: 40, dur: 0.4, peak: 0.45 }); },
  launcher: () => { tone({ type: "sine", f0: 260, f1: 70, dur: 0.18, peak: 0.4 }); noise({ dur: 0.1, peak: 0.12, f0: 900 }); },
  eshot: () => tone({ type: "triangle", f0: 700, f1: 380, dur: 0.07, peak: 0.06 }),
  hit: () => tone({ type: "square", f0: 1500, f1: 900, dur: 0.03, peak: 0.05 }),
  armor: () => tone({ type: "square", f0: 2400, f1: 1800, dur: 0.04, peak: 0.05 }),
  kill: () => { tone({ type: "sine", f0: 300, f1: 900, dur: 0.12, peak: 0.16 }); noise({ dur: 0.1, peak: 0.1, type: "bandpass", f0: 1500 }); },
  hurt: () => { tone({ type: "sawtooth", f0: 300, f1: 90, dur: 0.2, peak: 0.2, filt: "lowpass", q: 900 }); },
  boom: () => { noise({ dur: 0.7, peak: 0.6, f0: 1800, f1: 60 }); tone({ type: "sine", f0: 90, f1: 30, dur: 0.6, peak: 0.55 }); },
  pickup: () => { tone({ f0: 880, dur: 0.07, peak: 0.12 }); tone({ f0: 1320, dur: 0.1, peak: 0.12, t: 0.06 }); },
  rare: () => [660, 880, 1100, 1320].forEach((f, i) => tone({ type: "triangle", f0: f, dur: 0.14, peak: 0.13, t: i * 0.06 })),
  ammo: () => { noise({ dur: 0.04, peak: 0.15, type: "bandpass", f0: 2500 }); noise({ dur: 0.04, peak: 0.15, type: "bandpass", f0: 1800, t: 0.07 }); },
  reload: () => { noise({ dur: 0.04, peak: 0.16, type: "bandpass", f0: 1800, q: 3 }); noise({ dur: 0.05, peak: 0.18, type: "bandpass", f0: 1200, q: 3, t: 0.12 }); },
  empty: () => tone({ type: "square", f0: 300, dur: 0.03, peak: 0.06 }),
  bark: () => { tone({ type: "sawtooth", f0: 420, f1: 170, dur: 0.14, peak: 0.22, filt: "bandpass", q: 900 }); tone({ type: "square", f0: 520, f1: 260, dur: 0.08, peak: 0.06, filt: "lowpass", q: 1600 }); },
  roll: () => noise({ dur: 0.25, peak: 0.16, type: "bandpass", f0: 600, f1: 2400, q: 1.5 }),
  bite: () => { noise({ dur: 0.08, peak: 0.25, type: "bandpass", f0: 900, q: 2 }); tone({ type: "square", f0: 200, f1: 90, dur: 0.08, peak: 0.12 }); },
  heal: () => [523, 659, 784].forEach((f, i) => tone({ type: "sine", f0: f, dur: 0.16, peak: 0.12, t: i * 0.07 })),
  warn: () => tone({ type: "square", f0: 880, f1: 860, dur: 0.12, peak: 0.07, filt: "lowpass", q: 2000 }),
  roar: () => { tone({ type: "sawtooth", f0: 140, f1: 70, dur: 0.9, peak: 0.3, filt: "lowpass", q: 700 }); noise({ dur: 0.8, peak: 0.2, f0: 800, f1: 200 }); },
  honk: () => { tone({ type: "sawtooth", f0: 330, f1: 280, dur: 0.35, peak: 0.25, filt: "bandpass", q: 700 }); tone({ type: "square", f0: 335, f1: 285, dur: 0.35, peak: 0.08, filt: "lowpass", q: 1500 }); },
  laser: () => tone({ type: "sawtooth", f0: 1600, f1: 200, dur: 0.6, peak: 0.12, filt: "lowpass", q: 3000 }),
  tick: () => tone({ type: "sine", f0: 1200, dur: 0.05, peak: 0.1 }),
  crate: () => { noise({ dur: 0.12, peak: 0.2, type: "bandpass", f0: 500, q: 1.5 }); tone({ f0: 660, dur: 0.08, peak: 0.08, t: 0.08 }); },
  extract: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone({ type: "triangle", f0: f, dur: 0.25, peak: 0.15, t: i * 0.1 })),
  lose: () => [392, 330, 262, 196].forEach((f, i) => tone({ type: "triangle", f0: f, dur: 0.3, peak: 0.14, t: i * 0.16 })),
  click: () => tone({ type: "sine", f0: 700, dur: 0.04, peak: 0.08 }),
  buy: () => [784, 1047, 1568].forEach((f, i) => tone({ type: "triangle", f0: f, dur: 0.12, peak: 0.12, t: i * 0.05 })),
};
const GAP = { smg: 0.05, hit: 0.03, eshot: 0.05, armor: 0.06, kill: 0.04, pickup: 0.05, tick: 0.05, warn: 0.15 };
export function play(name) {
  if (!ctx || ctx.state !== "running" || vol.sfx <= 0) return;
  const t = ctx.currentTime, g = GAP[name] ?? 0.02;
  if (last[name] && t - last[name] < g) return;
  last[name] = t;
  try { SFX[name]?.(); } catch {}
}

/* ---------- 背景音乐：简单的步进音序器 ---------- */
// 每首：根音、音阶、速度、和弦进行
const TRACKS = [
  { root: 60, scale: [0, 2, 4, 7, 9], bpm: 112, prog: [0, 5, 3, 4] },        // 公园：大调五声
  { root: 57, scale: [0, 3, 5, 7, 10], bpm: 104, prog: [0, 3, 4, 0] },       // 小镇：小调五声
  { root: 62, scale: [0, 2, 4, 5, 7, 9, 11], bpm: 118, prog: [0, 4, 5, 3] }, // 港湾
  { root: 64, scale: [0, 2, 3, 5, 7, 8, 10], bpm: 124, prog: [0, 5, 3, 6] }, // 浮岛：小调
  { root: 55, scale: [0, 2, 4, 7, 9], bpm: 92, prog: [0, 3, 4, 3] },         // 基地
];
const CHORD = [0, 2, 4];
let musTimer = 0, cur = null, step = 0, nextT = 0, boss = false;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function deg(tr, d, oct = 0) {
  const s = tr.scale, n = s.length;
  const o = Math.floor(d / n);
  return tr.root + s[((d % n) + n) % n] + 12 * (o + oct);
}
function schedule() {
  if (!ctx || cur == null) return;
  const tr = TRACKS[cur];
  const spb = 60 / (tr.bpm * (boss ? 1.18 : 1)) / 2; // 八分音符
  while (nextT < ctx.currentTime + 0.25) {
    const t = nextT - ctx.currentTime;
    const bar = Math.floor(step / 8) % tr.prog.length, s8 = step % 8;
    const chordRoot = tr.prog[bar];
    if (s8 % 4 === 0) tone({ type: "triangle", f0: mtof(deg(tr, chordRoot, -2)), dur: spb * 3.5, peak: 0.16, t, bus: musBus });
    if (s8 === 6) tone({ type: "triangle", f0: mtof(deg(tr, chordRoot + 2, -2)), dur: spb * 1.5, peak: 0.12, t, bus: musBus });
    if (s8 === 0) CHORD.forEach((c) => tone({ type: "sine", f0: mtof(deg(tr, chordRoot + c, 0)), dur: spb * 7, peak: 0.035, a: 0.08, t, bus: musBus }));
    // 主旋律：伪随机但可重复
    const r = Math.sin((step + cur * 31) * 12.9898) * 43758.5453 % 1;
    if (s8 % 2 === 0 || Math.abs(r) > 0.6) {
      const d = chordRoot + [0, 2, 4, 1, 3, 5, 2, 4][(step + Math.floor(Math.abs(r) * 4)) % 8];
      tone({ type: "square", f0: mtof(deg(tr, d, 1)), dur: spb * 0.8, peak: 0.022, t, bus: musBus, filt: "lowpass", q: 2200 });
    }
    if (s8 % 4 === 0) tone({ type: "sine", f0: 120, f1: 45, dur: 0.12, peak: boss ? 0.28 : 0.18, t, bus: musBus });
    if (s8 % 2 === 1) noise({ dur: 0.03, peak: boss ? 0.05 : 0.03, type: "highpass", f0: 7000, t, bus: musBus });
    if (boss && s8 % 4 === 2) noise({ dur: 0.1, peak: 0.08, type: "bandpass", f0: 1800, t, bus: musBus });
    nextT += spb; step++;
  }
}
export function music(track, isBoss = false) {
  boss = !!isBoss;
  if (track === cur && (musTimer || !ctx)) return;
  cur = track;
  clearInterval(musTimer); musTimer = 0;
  if (track == null || !ctx) return; // 还没解锁音频：记下曲目，unlock() 时再开始
  step = 0; nextT = ctx.currentTime + 0.1;
  musTimer = setInterval(schedule, 90);
}
function resumeMusic() { if (cur != null && !musTimer) { const t = cur; cur = null; music(t, boss); } }
export const BASE_TRACK = 4;
