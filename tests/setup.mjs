/* ---------------------------------------------------------------
   tests/setup.mjs — what the app's modules expect from a browser,
   enough for them to load in Node, and a fixed clock. Every Node test
   imports this first.

   The clock is pinned to Thursday 12 November 2026, 9:00 AM in Los
   Angeles, so "tomorrow" and "next friday" have one right answer
   whatever day the suite runs. The browser tests don't import this:
   they run the real app in Chrome, on the real clock.
   --------------------------------------------------------------- */
process.env.TZ = 'America/Los_Angeles';

export const NOW = { y: 2026, m: 10, d: 12, h: 9 };       // month is 0-based, as Date takes it
const RealDate = Date;
const fixed = () => new RealDate(NOW.y, NOW.m, NOW.d, NOW.h, 0, 0).getTime();
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(fixed()); }
  static now() { return fixed(); }
};
/** Move the pinned clock to another time of the same day (the scheduler's "the part of today that has gone"). */
export const setHour = (h) => { NOW.h = h; };

const memory = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    clear: () => m.clear(), key: (i) => [...m.keys()].at(i) ?? null, get length() { return m.size; },
  };
};
// Node 25 has a localStorage of its own that needs a file; the app wants the browser's kind
Object.defineProperty(globalThis, 'localStorage', { value: memory(), configurable: true, writable: true });
Object.defineProperty(globalThis, 'sessionStorage', { value: memory(), configurable: true, writable: true });

const noop = () => {};
globalThis.addEventListener = noop;
globalThis.removeEventListener = noop;
globalThis.location = new URL('http://localhost:4173/app');
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
globalThis.cancelAnimationFrame = (t) => clearTimeout(t);
globalThis.document = {
  addEventListener: noop, removeEventListener: noop, hidden: false, visibilityState: 'visible',
  querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
  documentElement: { dataset: {}, style: { setProperty: noop } },
  body: { classList: { contains: () => false, add: noop, remove: noop, toggle: noop } },
};

// metrics.js sends its counts a minute after the first one; that timer mustn't hold a finished test file open for a minute
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => { const t = realSetTimeout(fn, ms, ...args); if (ms >= 10000) t.unref?.(); return t; };
