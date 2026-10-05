/* ---------------------------------------------------------------
   motion.js — how things move: springs, FLIP, entrances and exits.

   Every node is rebuilt on each change, so nothing can animate just by
   surviving a render. Motion is measured around a change instead: note
   where things are, apply the change, see where they are now, and play
   the difference (FLIP). Because the "before" is read off the screen,
   a move that interrupts another one starts from wherever the eye is,
   never from where the old animation was headed.

   Easing is a real spring, described the way Apple describes them —
   damping (1 = settles without overshoot) and response (roughly the
   seconds it takes to get there) — and sampled into CSS linear(), so
   things settle rather than stop. No library: this has to run unbundled.
   --------------------------------------------------------------- */

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const LINEAR_OK = typeof CSS !== 'undefined' && !!CSS.supports?.('transition-timing-function', 'linear(0, 1)');

/** A spring as a CSS easing plus the time it takes to settle. */
export function spring({ damping = 1, response = 0.35 } = {}) {
  const w = (2 * Math.PI) / response;
  const x = damping >= 1
    ? (t) => 1 - (1 + w * t) * Math.exp(-w * t)
    : (t) => {
      const wd = w * Math.sqrt(1 - damping * damping);
      return 1 - Math.exp(-damping * w * t) * (Math.cos(wd * t) + ((damping * w) / wd) * Math.sin(wd * t));
    };
  let settle = 0;
  for (let t = 0; t <= 3; t += 0.004) if (Math.abs(1 - x(t)) > 0.002) settle = t;
  settle += 0.004;
  if (!LINEAR_OK) return { easing: 'cubic-bezier(.2,0,0,1)', duration: Math.round(response * 900) };
  const n = 48, pts = [];
  for (let i = 0; i <= n; i++) pts.push(+x((settle * i) / n).toFixed(4));
  pts[n] = 1;
  return { easing: `linear(${pts.join(', ')})`, duration: Math.round(settle * 1000) };
}

/* The house springs. Chrome settles critically damped; only something that
   was thrown or dropped — it arrives with momentum — is allowed to overshoot. */
export const SPRING = {
  ui: spring({ damping: 1, response: 0.38 }),
  quick: spring({ damping: 1, response: 0.24 }),
  land: spring({ damping: 0.8, response: 0.34 }),
};
const css = document.documentElement.style;
css.setProperty('--spring', SPRING.ui.easing);
css.setProperty('--spring-dur', SPRING.ui.duration + 'ms');
css.setProperty('--spring-quick', SPRING.quick.easing);
css.setProperty('--spring-quick-dur', SPRING.quick.duration + 'ms');

/** Apple's rubber band: past a bound, each extra pixel moves the thing less. */
export function rubber(v, min, max, span = 300, k = 0.55) {
  const band = (o) => (o * span * k) / (span + k * Math.abs(o));
  if (v < min) return min - band(min - v);
  if (v > max) return max + band(v - max);
  return v;
}

/**
 * Animate whatever `mutate` moves. Elements opt in with data-flip="<key>",
 * a key that stays the same across renders (a task id, not a node). mutate
 * must leave the new DOM in place before it returns — call flush() in it.
 * Things that appear fade in; up to `ghosts` things that vanish fade out
 * where they were, so a list closes up around a gap instead of snapping.
 */
export function flip(mutate, { ghosts = 6 } = {}) {
  if (reduced()) return mutate();
  const before = new Map();
  for (const n of document.querySelectorAll('[data-flip]')) before.set(n.dataset.flip, { n, r: n.getBoundingClientRect() });
  const out = mutate();
  const seen = new Set();
  const { easing, duration } = SPRING.ui;
  for (const n of document.querySelectorAll('[data-flip]')) {
    const key = n.dataset.flip;
    seen.add(key);
    const old = before.get(key);
    if (!old) {
      if (before.size) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,0,0,1)' });
      continue;
    }
    const r = n.getBoundingClientRect();
    const dx = old.r.left - r.left, dy = old.r.top - r.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration, easing });
  }
  const gone = [...before].filter(([k, { r }]) => !seen.has(k) && r.height > 0);
  if (gone.length <= ghosts) for (const [, { n, r }] of gone) ghost(n, r);
  return out;
}

/** A copy of a vanished node, left where it was and faded out. */
function ghost(n, r) {
  const g = n.cloneNode(true);
  // a ghost must not be mistaken for the real thing by anything that looks rows up
  const ATTRS = ['data-flip', 'data-keep', 'data-scroll', 'data-id', 'data-check', 'data-blk', 'id', 'tabindex'];
  for (const x of [g, ...g.querySelectorAll('*')]) for (const a of ATTRS) x.removeAttribute(a);
  g.classList.add('flip-ghost');
  g.setAttribute('aria-hidden', 'true');
  Object.assign(g.style, {
    position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
    margin: '0', boxSizing: 'border-box', pointerEvents: 'none', zIndex: '4',
  });
  document.body.append(g);
  const a = g.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.985)' }],
    { duration: 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
  a.finished.then(() => g.remove(), () => g.remove());
}

/** Start a connected node in its .entering style and let its transition carry it in. */
export function enter(node) {
  if (!node || reduced()) return node;
  node.classList.add('entering');
  void node.offsetWidth;                 // commit the start state, or there is nothing to transition from
  node.classList.remove('entering');
  return node;
}

/**
 * Play a node's exit (its .leaving style), then remove it. Returns a handle:
 * cancel() brings it back, and because exits are transitions rather than
 * keyframes, it reverses from wherever it had got to instead of jumping.
 * `reflow` glides the node's siblings into the space it leaves.
 */
export function leave(node, { ms = 180, then, reflow = false, remove = true } = {}) {
  const none = { cancel() { return false; } };
  if (!node?.isConnected) { then?.(); return none; }
  if (reduced()) { if (remove) node.remove(); then?.(); return none; }
  node.classList.add('leaving');
  let done = false;
  const timer = setTimeout(() => {
    if (done) return;
    done = true;
    const sibs = reflow && node.parentNode ? [...node.parentNode.children].filter((s) => s !== node) : [];
    const tops = sibs.map((s) => s.getBoundingClientRect().top);
    if (remove) node.remove();
    sibs.forEach((s, i) => {
      const dy = tops[i] - s.getBoundingClientRect().top;
      if (Math.abs(dy) > 0.5) s.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], SPRING.quick);
    });
    then?.();
  }, ms);
  return { cancel() { if (done) return false; done = true; clearTimeout(timer); node.classList.remove('leaving'); return true; } };
}
