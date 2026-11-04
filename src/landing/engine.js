/* ---------------------------------------------------------------
   landing/engine.js — the landing page's scroll engine.

   Everything on the page is a function of how far you have scrolled,
   so one pass per frame reads scrollY and writes the lot: the top bar's
   progress line, the hero's ruled lines, and each pinned section's demo. A
   pinned section's progress is how far through its own height you are,
   0 at its top and 1 when its sticky content is about to scroll away.
   Scenes write text, classes and CSS custom properties, never layout,
   so a frame stays cheap however fast you scroll.

   On a narrow screen nothing is pinned: each demo plays once, on a
   clock, as it scrolls into view. The hero's demo plays on a clock at
   every width, and again whenever it comes back on screen. With reduced
   motion every demo is drawn finished and nothing moves.
   --------------------------------------------------------------- */
import { reduced } from '../ui/motion.js';

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Where t sits between a and b, as 0–1: the design's timing windows are written this way. */
export const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const fix = (n, d = 3) => +n.toFixed(d);
/** The app's landing spring (motion.js SPRING.land: damping 0.8, response 0.34) as a function of 0–1,
    so a scrubbed drop settles the way a real one does, overshoot and all. */
export function settle(t) {
  const w = (2 * Math.PI) / 0.34, z = 0.8, wd = w * Math.sqrt(1 - z * z), tau = t * 0.44;
  return t >= 1 ? 1 : 1 - Math.exp(-z * w * tau) * (Math.cos(wd * tau) + ((z * w) / wd) * Math.sin(wd * tau));
}

const narrowQ = matchMedia('(max-width: 900px)');
const narrow = () => narrowQ.matches;

const scenes = [];
const resizers = [];
/** Run `fn` now and whenever the window changes size (close-ups refit themselves). */
export function onResize(fn) { resizers.push(fn); }
/**
 * Register a pinned section. `draw(p)` is called whenever its progress (0–1) changes.
 * @param {HTMLElement} el the tall <section>
 * @param {(p:number)=>void} draw
 * @param {{dur?: number, cue?: HTMLElement, at?: (r: DOMRect, V: number) => number, clock?: boolean,
 *   ready?: (r: DOMRect, V: number) => boolean}} opts dur: how long the demo plays on a narrow screen, in ms;
 *   cue: the element whose arrival starts it there (default: the section); at: for a section that isn't pinned,
 *   its progress from its rect and the viewport height, which then follows the scroll at every width; clock:
 *   play on the clock at every width, and again each time the cue comes back after leaving the screen; ready:
 *   when the cue counts as arrived, from its rect (default: its bottom edge in view)
 */
export function scene(el, draw, { dur = 3200, cue = el, at = null, clock = false, ready = null } = {}) {
  scenes.push({ el, draw, dur, cue, at, clock, ready, last: -1, start: 0 });
}

/* ------------------------------ top bar + hero ------------------------------ */
const root = document.documentElement;
const top = document.getElementById('lp-top');
const hero = document.querySelector('.lp-hero');

function drawChrome(y, max) {
  top.style.setProperty('--p', max > 0 ? clamp01(y / max).toFixed(4) : 0);
  top.classList.toggle('scrolled', y > 20);
  // The logo's two ruled lines run in behind the demo over the first 700px.
  const hp = reduced() || narrow() ? 1 : clamp01(y / 700);
  hero.style.setProperty('--bar', (0.18 + 0.82 * hp).toFixed(4));
}

/* ------------------------------ the frame ------------------------------ */
function progress(s, V, now) {
  if (reduced()) return 1;
  const r = s.el.getBoundingClientRect();
  if (s.at) return clamp01(s.at(r, V));
  if (!narrow() && !s.clock) return clamp01(-r.top / Math.max(1, r.height - V));
  // Narrow: start the clock once the whole demo is in view, then play it through once. The
  // action sits at the bottom of the taller ones, so the bottom edge arriving is the cue.
  // At the foot of the page the edge can't rise any further, so being on screen is enough there.
  const c = s.cue === s.el ? r : s.cue.getBoundingClientRect();
  // a clocked demo that has finished and left the screen starts over, so coming back shows it again
  if (s.clock && s.start && now - s.start >= s.dur && (c.bottom < 0 || c.top > V)) s.start = 0;
  const end = window.scrollY >= root.scrollHeight - V - 2;
  const arrived = s.ready ? s.ready(c, V) : c.bottom > 0 && (c.bottom < V * 0.95 || (end && c.bottom <= V + 1));
  if (!s.start && arrived) s.start = now;
  return s.start ? clamp01((now - s.start) / s.dur) : 0;
}

let raf = 0;
function frame(now = performance.now()) {
  raf = 0;
  const y = window.scrollY, V = window.innerHeight;
  drawChrome(y, root.scrollHeight - V);
  let playing = false;
  for (const s of scenes) {
    const p = progress(s, V, now);
    if (s.start && p < 1) playing = true;
    if (p !== s.last) { s.last = p; s.draw(p); }
  }
  if (playing) schedule();
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(frame); };

/** Begin listening; call once every scene has registered. */
export function start() {
  const redraw = () => { scenes.forEach((s) => { s.last = -1; s.start = 0; }); schedule(); };
  let sized = 0;
  const resize = () => { resizers.forEach((fn) => fn()); scenes.forEach((s) => { s.last = -1; }); schedule(); };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(resize, 80); });
  document.fonts?.ready.then(resize);                      // sizes are only true once the fonts are in
  resizers.forEach((fn) => fn());
  narrowQ.addEventListener('change', redraw);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', redraw);
  frame();
}
