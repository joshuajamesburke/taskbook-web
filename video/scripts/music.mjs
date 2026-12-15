/* ---------------------------------------------------------------
   music.mjs — the ad's soundtrack, synthesized from nothing.

   An upbeat 120 BPM house cue written to the ad's own beat grid
   (src/timeline.mjs), so the drop hits on the first card, a riser
   and a roll lead into every wipe, and the last chord rings out
   over the end band. No samples, no downloads, nothing to license:
   every sound is an oscillator or seeded noise through a filter.

   Writes public/music.wav (the cue) and public/sfx.wav (a whoosh
   and a low hit for each wipe) as 16-bit stereo, 44.1 kHz. Kept
   apart so a licensed track can replace the cue and keep the
   whooshes.

   node scripts/music.mjs
   --------------------------------------------------------------- */
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BEAT, BAR, FPS, TOTAL_S, SHOTS, WIPES, WIPE_F } from '../src/timeline.mjs';

const SR = 44100;
const N = Math.ceil(TOTAL_S * SR);
const TAU = Math.PI * 2;

/* ------------------------------ plumbing ------------------------------ */
function seeded(seed) {           // mulberry32: the same noise on every run
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1;
  };
}
const noise = seeded(7);
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

class Bus {
  constructor() { this.L = new Float32Array(N); this.R = new Float32Array(N); }
  add(i, x, pan = 0) {
    if (i < 0 || i >= N) return;
    this.L[i] += x * Math.cos((pan + 1) * Math.PI / 4) * Math.SQRT2;
    this.R[i] += x * Math.sin((pan + 1) * Math.PI / 4) * Math.SQRT2;
  }
}
const music = new Bus(), fx = new Bus();
const verb = new Float32Array(N);           // reverb send, mono
const duck = new Float32Array(N).fill(1);   // the kick's sidechain

/** RBJ biquad, retuned as it runs. */
class Biquad {
  constructor() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  set(type, f, q) {
    const w = TAU * Math.min(f, SR * 0.45) / SR, a = Math.sin(w) / (2 * q), c = Math.cos(w);
    let b0, b1, b2;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else { b0 = a; b1 = 0; b2 = -a; }
    const a0 = 1 + a;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = -2 * c / a0; this.a2 = (1 - a) / a0;
    return this;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}
/** A band-limited saw (polyBLEP), so the stabs don't fizz. */
function saw(ph, dt) {
  let b = 0;
  if (ph < dt) { const t = ph / dt; b = t + t - t * t - 1; }
  else if (ph > 1 - dt) { const t = (ph - 1) / dt; b = t * t + t + t + 1; }
  return 2 * ph - 1 - b;
}
const at = (sec) => Math.round(sec * SR);

/* ------------------------------ instruments ------------------------------ */
function kick(t0, g = 1) {
  const s = at(t0), len = at(0.5);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    ph += (46 + 120 * Math.exp(-t * 30)) / SR;
    const x = Math.sin(TAU * ph) * Math.exp(-t * 6.5) * Math.min(1, t / 0.0015) + noise() * Math.exp(-t * 500) * 0.25;
    music.add(s + i, x * g * 0.75);
  }
  for (let i = 0; i < at(0.4); i++) {
    const j = s + i;
    if (j < N) duck[j] = Math.min(duck[j], 1 - 0.7 * Math.exp(-(i / SR) / 0.1));
  }
}
function clap(t0, g = 1, pan = 0) {
  const s = at(t0), bp = new Biquad().set('bp', 1300, 0.8);
  for (let i = 0; i < at(0.35); i++) {
    const t = i / SR;
    let e = 0;
    for (const o of [0, 0.011, 0.022]) if (t >= o) e = Math.max(e, Math.exp(-(t - o) * 280));
    if (t > 0.03) e = Math.max(e, 0.55 * Math.exp(-(t - 0.03) * 16));
    const x = bp.run(noise()) * e * g * 2.2;
    music.add(s + i, x, pan);
    if (s + i < N) verb[s + i] += x * 0.4;
  }
}
function hat(t0, g = 1, open = false, pan = 0) {
  const s = at(t0), hp = new Biquad().set('hp', 7500, 0.7);
  const len = at(open ? 0.3 : 0.06);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    music.add(s + i, hp.run(noise()) * Math.exp(-t * (open ? 14 : 80)) * g * 0.5, pan);
  }
}
function crash(t0, g = 1, bus = music) {
  const s = at(t0), hl = new Biquad().set('hp', 3800, 0.7), hr = new Biquad().set('hp', 3800, 0.7);
  for (let i = 0; i < at(2.6); i++) {
    const e = Math.exp(-(i / SR) * 1.7) * g * 0.35;
    if (s + i >= N) break;
    bus.L[s + i] += hl.run(noise()) * e;
    bus.R[s + i] += hr.run(noise()) * e;
  }
}
/** Detuned saws through a lowpass that snaps shut: the house chord stab. With `pad`, a slow swell instead. */
function chord(t0, notes, len, g = 1, { pad = false, open = 1 } = {}) {
  const s = at(t0), n = at(len + (pad ? 1.2 : 0.08));
  const voices = [];
  notes.forEach((m, k) => [-9, 0, 9].forEach((cents, v) => voices.push({
    f: mtof(m) * 2 ** (cents / 1200), ph: (k * 0.37 + v * 0.21) % 1, pan: [-0.55, 0, 0.55][v] * (k % 2 ? 1 : -1) * 0.8,
  })));
  const fl = new Biquad(), fr = new Biquad();
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    if (i % 32 === 0) {
      const cut = pad ? 900 + 700 * Math.min(1, t / 1.5) : 700 + 4600 * open * Math.exp(-t * 7);
      fl.set('lp', cut, pad ? 0.8 : 1.4); fr.set('lp', cut, pad ? 0.8 : 1.4);
    }
    let l = 0, r = 0;
    for (const v of voices) {
      v.ph = (v.ph + v.f / SR) % 1;
      const x = saw(v.ph, v.f / SR);
      l += x * (1 - v.pan) * 0.5; r += x * (1 + v.pan) * 0.5;
    }
    const env = pad
      ? Math.min(1, t / 0.5) * (t > len ? Math.exp(-(t - len) * 3) : 1)
      : Math.min(1, t / 0.004) * Math.exp(-t * 6) * (t > len ? Math.max(0, 1 - (t - len) / 0.06) : 1);
    const k = env * g * 0.28 / Math.sqrt(notes.length) * (s + i < N ? duck[s + i] : 1);
    const yl = fl.run(l) * k, yr = fr.run(r) * k;
    if (s + i >= N) break;
    music.L[s + i] += yl; music.R[s + i] += yr;
    verb[s + i] += (yl + yr) * 0.35;
  }
}
function bass(t0, m, len, g = 1) {
  const s = at(t0), f = mtof(m), lp = new Biquad().set('lp', 520, 1.1);
  let ph = 0;
  for (let i = 0; i < at(len + 0.03); i++) {
    const t = i / SR;
    ph = (ph + f / SR) % 1;
    const env = Math.min(1, t / 0.003) * Math.exp(-t * 3.5) * (t > len ? Math.max(0, 1 - (t - len) / 0.03) : 1);
    const x = lp.run(Math.sin(TAU * ph) * 0.8 + saw(ph, f / SR) * 0.7) * env * g * 0.5;
    music.add(s + i, x * (0.4 + 0.6 * (s + i < N ? duck[s + i] : 1)));
  }
}
/** Noise swept up through a band: builds into a drop. */
function riser(t0, len, g = 1) {
  const s = at(t0), bp = new Biquad();
  for (let i = 0; i < at(len); i++) {
    const k = i / at(len);
    if (i % 32 === 0) bp.set('bp', 400 * (18 ** k), 1.2);
    const x = bp.run(noise()) * k * k * g * 0.45;
    music.add(s + i, x, Math.sin(k * 9) * 0.3);
    if (s + i < N) verb[s + i] += x * 0.3;
  }
}
/** A whoosh that travels left to right, as the wipe's bars do. */
function whoosh(t0, len, g = 1) {
  const s = at(t0), bp = new Biquad();
  for (let i = 0; i < at(len); i++) {
    const k = i / at(len);
    if (i % 32 === 0) bp.set('bp', 600 * (9 ** Math.sin(k * Math.PI / 2)), 0.9);
    fx.add(s + i, bp.run(noise()) * Math.sin(Math.PI * k) ** 2 * g * 0.9, -0.8 + 1.6 * k);
  }
}
function boom(t0, g = 1) {
  const s = at(t0);
  let ph = 0;
  for (let i = 0; i < at(0.9); i++) {
    const t = i / SR;
    ph += (38 + 40 * Math.exp(-t * 9)) / SR;
    fx.add(s + i, Math.sin(TAU * ph) * Math.exp(-t * 4) * Math.min(1, t / 0.002) * g * 0.7);
  }
}

/* ------------------------------ the arrangement ------------------------------ */
// I–V–vi–IV in C, voiced as house chords: Cmaj9, G6/9, Am9, Fmaj9 (roots for the bass)
const CHORDS = {
  C: { notes: [60, 64, 67, 71, 74], root: 36 },
  G: { notes: [59, 62, 67, 69, 74], root: 43 },
  Am: { notes: [57, 60, 64, 67, 71], root: 45 },
  F: { notes: [53, 57, 60, 64, 67], root: 41 },
};
const LOOP = ['C', 'G', 'Am', 'F'];
const bars = Math.round(TOTAL_S / BAR);
const cardBars = SHOTS.filter((s) => s.kind === 'card' || s.kind === 'end').map((s) => s.start / FPS / BAR);
const endBar = SHOTS.find((s) => s.kind === 'end').start / FPS / BAR;
const b2t = (bar, beat = 0) => (bar * 4 + beat) * BEAT;

// bars 1–2: the intro, a hit on each of the six beats the brain dump lands on, then a roll into the drop
['Am', 'Am', 'Am', 'Am', 'F', 'F'].forEach((c, i) => {
  kick(b2t(0, i), 0.9);
  chord(b2t(0, i), CHORDS[c].notes, 0.22, 1.1, { open: 0.6 + i * 0.08 });
  bass(b2t(0, i), CHORDS[c].root - 12, 0.3, 0.9);
});
for (let i = 0; i < 16; i++) hat(b2t(1, i / 4), 0.15 + 0.5 * (i / 16), false, (i % 2 ? 0.3 : -0.3));
for (let i = 0; i < 7; i++) clap(b2t(1, 2 + i / 4), 0.25 + 0.12 * i);   // the last 16th stays empty: a breath before the drop
riser(b2t(1, 0), BAR - 0.06, 1);

// the groove, from the first card to the end band's second bar
for (let b = 2; b < endBar + 2; b++) {
  const ch = CHORDS[LOOP[(b - 2) % 4]];
  const lastBeforeCard = cardBars.includes(b + 1);
  for (let beat = 0; beat < 4; beat++) {
    kick(b2t(b, beat));
    if (beat % 2) clap(b2t(b, beat), 0.9);
    hat(b2t(b, beat + 0.5), 0.55, true, 0.15);
    hat(b2t(b, beat + 0.25), 0.22, false, -0.35);
    hat(b2t(b, beat + 0.75), 0.28, false, 0.35);
    bass(b2t(b, beat + 0.5), ch.root, 0.2);
  }
  bass(b2t(b, 3.75), ch.root + 12, 0.1, 0.7);
  for (const p of [0.75, 1.5, 2.75, 3.5]) chord(b2t(b, p), ch.notes, 0.16, 1);
  if (cardBars.includes(b)) crash(b2t(b, 0), 0.9);
  if (lastBeforeCard) {
    riser(b2t(b, 2), 2 * BEAT - 0.04, 0.8);
    for (let i = 0; i < 4; i++) clap(b2t(b, 3 + i / 4), 0.35 + 0.15 * i, (i % 2 ? 0.25 : -0.25));
  }
}
// the last bar: one big chord that rings out over the end band
kick(b2t(endBar + 2), 1.1);
crash(b2t(endBar + 2), 1);
chord(b2t(endBar + 2), [...CHORDS.C.notes, 72], 0.5, 1.4, { open: 1 });
chord(b2t(endBar + 2), CHORDS.C.notes, BAR * 0.7, 0.9, { pad: true });
bass(b2t(endBar + 2), CHORDS.C.root, 1.2, 1);

// the wipes: a whoosh that peaks as the bars cover the cut, and a low hit on it
for (const w of WIPES) {
  const cut = w.frame / FPS;
  whoosh(cut - WIPE_F / FPS - 0.12, 0.5, 1);
  boom(cut, 0.8);
}

/* ------------------------------ reverb, master, write ------------------------------ */
function reverb() {
  const combs = [1116, 1188, 1277, 1356, 1422, 1491].map((d) => ({ d, bl: new Float32Array(d), br: new Float32Array(d + 23), il: 0, ir: 0, fl: 0, fr: 0 }));
  const aps = [556, 441, 341].map((d) => ({ bl: new Float32Array(d), br: new Float32Array(d + 17), il: 0, ir: 0 }));
  for (let i = 0; i < N; i++) {
    const x = verb[i] * 0.2;
    let l = 0, r = 0;
    for (const c of combs) {
      const ol = c.bl[c.il], or = c.br[c.ir];
      c.fl = ol * 0.7 + c.fl * 0.3; c.fr = or * 0.7 + c.fr * 0.3;
      c.bl[c.il] = x + c.fl * 0.8; c.br[c.ir] = x + c.fr * 0.8;
      c.il = (c.il + 1) % c.bl.length; c.ir = (c.ir + 1) % c.br.length;
      l += ol; r += or;
    }
    for (const a of aps) {
      const bl = a.bl[a.il], br = a.br[a.ir];
      a.bl[a.il] = l + bl * 0.5; a.br[a.ir] = r + br * 0.5;
      l = bl - l * 0.5; r = br - r * 0.5;
      a.il = (a.il + 1) % a.bl.length; a.ir = (a.ir + 1) % a.br.length;
    }
    music.L[i] += l * 0.5; music.R[i] += r * 0.5;
  }
}
reverb();

/** Soft-clip, bring the peak to `peak`, and fade the last `fade` seconds. */
function master(bus, peak, fade) {
  const drive = 1.3, norm = Math.tanh(drive);
  let max = 0;
  for (const ch of [bus.L, bus.R]) for (let i = 0; i < N; i++) { ch[i] = Math.tanh(ch[i] * drive) / norm; max = Math.max(max, Math.abs(ch[i])); }
  const g = max ? peak / max : 1, f0 = N - at(fade);
  for (const ch of [bus.L, bus.R]) for (let i = 0; i < N; i++) ch[i] *= g * (i > f0 ? (N - i) / (N - f0) : 1);
  return { peak: max * g };
}
function wav(bus, file) {
  const data = Buffer.alloc(44 + N * 4);
  data.write('RIFF', 0); data.writeUInt32LE(36 + N * 4, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
  data.writeUInt32LE(SR, 24); data.writeUInt32LE(SR * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, bus.L[i])) * 32767), 44 + i * 4);
    data.writeUInt16LE(Math.round(Math.max(-1, Math.min(1, bus.R[i])) * 32767) & 0xffff, 46 + i * 4);
  }
  writeFileSync(file, data);
}
/** RMS over the whole cue, in dBFS: a rough loudness check. */
const rms = (bus) => { let s = 0; for (let i = 0; i < N; i++) s += bus.L[i] ** 2 + bus.R[i] ** 2; return 10 * Math.log10(s / (2 * N)); };

const out = fileURLToPath(new URL('../public/', import.meta.url));
mkdirSync(out, { recursive: true });
master(music, 0.89, 0.6);
master(fx, 0.7, 0.05);
wav(music, out + 'music.wav');
wav(fx, out + 'sfx.wav');
console.log(`music.wav ${TOTAL_S.toFixed(2)}s, ${bars} bars at ${Math.round(60 / BEAT)} BPM, RMS ${rms(music).toFixed(1)} dBFS`);
console.log(`sfx.wav   ${WIPES.length} wipes`);
