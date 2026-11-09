/* ---------------------------------------------------------------
   drag.js — picking a task up and putting it down.

   The browser's own drag and drop shows a see-through snapshot and a
   line where the task will land, and nothing moves until you let go.
   This is pointer-driven instead, and behaves like a card on a table:
   the task lifts out (a solid copy with a shadow, held where it was
   grabbed), the space it leaves becomes a slot that travels with it,
   and the rest of the list slides apart to make room. Letting go
   settles the copy into the slot and only then writes the change, so
   the redraw lands exactly where the eye already is. Esc glides it
   home; letting go over nothing keeps the last place it was offered.

   Two kinds of target:
   - sortable(area, body, opts): a list it goes into at a position (a
     section, a board column, a task's sub-tasks). The area is what the
     pointer has to be over; the body holds the items.
   - dropZone(node, opts): something it is dropped onto (a project in
     the sidebar, a calendar slot), which highlights instead.
   While a drag is on, renders wait (dragLock): a sync landing mid-drag
   would otherwise rebuild the list out from under the pointer.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { SPRING, reduced, flip } from './motion.js';
import { flush, emit } from '../store.js';

const THRESHOLD = 5;      // px of travel before a press becomes a drag (mouse, pen)
const HOLD = 280;         // ms a finger rests before it picks up (touch), so a swipe still scrolls
const EDGE = 56;          // px from a scroller's edge where it starts scrolling by itself

export const dragLock = { active: false, pending: false };

const areas = new WeakMap();
const zones = new WeakMap();

/** opts: accepts(id), reorder (does the position mean anything), commit(id, { beforeId, afterId, same }). */
export function sortable(area, body, opts = {}) {
  area.dataset.sort = '';
  areas.set(area, { body, accepts: () => true, reorder: true, commit: null, ...opts });
}

/** opts: accepts(id), drop(id). */
export function dropZone(node, opts) {
  node.dataset.drop = '';
  zones.set(node, { accepts: () => true, ...opts });
}

/** The handle is what gets pressed (a row, a card, a chip); the item that moves is its closest [data-drag-item]. */
export function dragItem(handle, id) {
  handle.addEventListener('pointerdown', (e) => press(e, handle, id));
}

/* ------------------------------ the gesture ------------------------------ */
let d = null;
let settling = false;
let suppressClickUntil = 0;

// the release of a drag is not a click on whatever was under it
window.addEventListener('click', (e) => {
  if (performance.now() < suppressClickUntil) { e.preventDefault(); e.stopPropagation(); suppressClickUntil = 0; }
}, true);

function press(e, handle, id) {
  if (d || settling || e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable], a[href], .no-drag')) return;
  const touch = e.pointerType === 'touch';
  d = { id, handle, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, started: false, touch };
  if (touch) d.timer = setTimeout(() => { if (d && !d.started) start(); }, HOLD);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  if (touch) window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
}

function onMove(e) {
  if (!d || e.pointerId !== d.pointer) return;
  d.x = e.clientX; d.y = e.clientY;
  if (!d.started) {
    const far = Math.hypot(d.x - d.x0, d.y - d.y0);
    if (d.touch) { if (far > 8) unlisten(); return; }    // moved before the hold: that was a scroll
    if (far < THRESHOLD) return;
    start();
  }
  follow();
  place();
}

// once a finger has picked something up, the page mustn't scroll under it
function onTouchMove(e) { if (d?.started) e.preventDefault(); }

function onUp(e) {
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.started) { unlisten(); return; }                 // a press that never travelled: a click
  release(false);
}
function onCancel() { if (d?.started) release(true); else unlisten(); }
function onKey(e) { if (e.key === 'Escape' && d?.started) { e.preventDefault(); e.stopPropagation(); release(true); } }
const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };

function unlisten() {
  if (!d) return;
  clearTimeout(d.timer);
  cancelAnimationFrame(d.raf);
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('pointercancel', onCancel, true);
  window.removeEventListener('touchmove', onTouchMove, { capture: true });
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('contextmenu', swallow, true);
  if (!d.started) d = null;
}

/* ------------------------------ lifting ------------------------------ */
const SCRUB = ['data-flip', 'data-keep', 'data-scroll', 'data-id', 'data-check', 'data-drag-item', 'data-sort', 'data-drop', 'id', 'tabindex'];

function start() {
  const item = d.handle.closest('[data-drag-item]') || d.handle;
  const r = d.handle.getBoundingClientRect();
  Object.assign(d, {
    started: true, item,
    home: { parent: item.parentNode, next: item.nextSibling },
    origin: item.parentNode?.closest('[data-sort]') || null,
    gx: d.x0 - r.left, gy: d.y0 - r.top,                  // held where it was grabbed, not by its corner
    zone: null,
  });

  const copy = d.handle.cloneNode(true);
  for (const n of [copy, ...copy.querySelectorAll('*')]) for (const a of SCRUB) n.removeAttribute(a);
  copy.classList.remove('sel', 'completing', 'drag-ph');
  copy.classList.add('lifted');
  copy.setAttribute('aria-hidden', 'true');
  Object.assign(copy.style, { width: r.width + 'px', height: r.height + 'px' });
  const lift = document.createElement('div');
  lift.className = 'drag-lift';
  lift.append(copy);
  document.body.append(lift);
  d.lift = lift; d.copy = copy;

  item.classList.add('drag-ph-item');
  d.handle.classList.add('drag-ph');
  document.body.classList.add('tb-drag');
  getSelection()?.removeAllRanges();
  dragLock.active = true;
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('contextmenu', swallow, true);   // a long press on a phone would open the task menu
  follow();
  if (!reduced()) d.lifted = copy.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.02)' }], { ...SPRING.quick, fill: 'forwards' });
  requestAnimationFrame(() => copy.classList.add('up'));    // the shadow grows in by transition
  if (d.touch) navigator.vibrate?.(8);
  d.raf = requestAnimationFrame(autoScroll);
}

function follow() { d.lift.style.transform = `translate3d(${d.x - d.gx}px, ${d.y - d.gy}px, 0)`; }

/* ------------------------------ where it would land ------------------------------ */
const ty = (n) => { const t = getComputedStyle(n).transform; return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0; };
const isItem = (n) => n.nodeType === 1 && n.hasAttribute('data-drag-item');

function place() {
  const under = document.elementFromPoint(d.x, d.y);
  const zn = under?.closest('[data-drop]');
  const z = zn && zones.get(zn);
  setZone(z && z.accepts(d.id) ? zn : null);
  if (d.zone) return;                                      // over a drop zone the slot waits where it was

  const an = under?.closest('[data-sort]');
  const a = an && areas.get(an);
  if (!a) return;
  const own = an === d.origin;
  if (!own && !a.accepts(d.id)) return;
  if (own && !a.reorder) {                                 // a list whose order isn't manual only offers its old place back
    if (d.item.parentNode !== d.home.parent || d.item.nextSibling !== d.home.next) moveSlot(() => d.home.parent.insertBefore(d.item, d.home.next));
    return;
  }

  // Count the items whose middle is above the middle of the card being carried (not the pointer, so a tall card
  // grabbed by its top still goes where it looks like it will), measured as if the slot weren't there and ignoring
  // any slide in progress. Measured any other way, an item that moves to make room moves back under the card.
  const body = a.body, ph = d.item;
  const mid = d.y - d.gy + d.copy.offsetHeight / 2;
  const items = [...body.children].filter((n) => isItem(n) && n !== ph);
  const inHere = ph.parentNode === body;
  const phTop = inHere ? ph.getBoundingClientRect().top - ty(ph) : 0;
  const gap = parseFloat(getComputedStyle(body).rowGap) || 0;
  const room = inHere ? ph.offsetHeight + gap : 0;
  let idx = 0;
  for (const n of items) {
    let top = n.getBoundingClientRect().top - ty(n);
    if (inHere && top > phTop) top -= room;
    if (top + n.offsetHeight / 2 < mid) idx++; else break;
  }
  const now = inHere ? items.filter((n) => n.compareDocumentPosition(ph) & Node.DOCUMENT_POSITION_FOLLOWING).length : -1;
  if (now === idx) return;
  moveSlot(() => {
    if (items[idx]) body.insertBefore(ph, items[idx]);
    else if (items.length) body.insertBefore(ph, items[items.length - 1].nextSibling);
    else body.prepend(ph);                                 // before the composer, which always comes last
  });
}

function setZone(zn) {
  if (zn === d.zone) return;
  d.zone?.classList.remove('drop-target');
  zn?.classList.add('drop-target');
  d.zone = zn;
}

/* The slot moves in the DOM; everything it displaces (other rows, cards, the section heads below) slides from
   where it was to where it is. A slide interrupted by the next move starts from wherever it had got to. */
let slides = [];
function moveSlot(mutate) {
  const nodes = [...document.querySelectorAll('[data-flip]')];
  const before = nodes.map((n) => n.getBoundingClientRect().top);
  const beforeX = nodes.map((n) => n.getBoundingClientRect().left);
  slides.forEach((s) => s.cancel());
  slides = [];
  mutate();
  if (reduced()) return;
  nodes.forEach((n, i) => {
    const r = n.getBoundingClientRect();
    const dx = beforeX[i] - r.left, dy = before[i] - r.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    slides.push(n.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], SPRING.quick));
  });
}

/* ------------------------------ scrolling at the edges ------------------------------ */
function scrollers(x, y) {
  let v = null, h = null;
  for (let n = document.elementFromPoint(x, y); n && n !== document.body; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (!v && /(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) v = n;
    if (!h && /(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) h = n;
  }
  return { v: v || document.getElementById('view'), h };
}
const speed = (dist) => (dist < EDGE ? Math.ceil(Math.min(1, (EDGE - dist) / EDGE) ** 2 * 22) : 0);

function autoScroll() {
  if (!d?.started) return;
  const { v, h } = scrollers(d.x, d.y);
  let moved = false;
  if (v) {
    const r = v.getBoundingClientRect();
    const up = speed(d.y - r.top), down = speed(r.bottom - d.y);
    const before = v.scrollTop;
    if (up) v.scrollTop -= up; else if (down) v.scrollTop += down;
    moved ||= v.scrollTop !== before;
  }
  if (h) {
    const r = h.getBoundingClientRect();
    const left = speed(d.x - r.left), right = speed(r.right - d.x);
    const before = h.scrollLeft;
    if (left) h.scrollLeft -= left; else if (right) h.scrollLeft += right;
    moved ||= h.scrollLeft !== before;
  }
  if (moved) { slides.forEach((s) => s.finish()); slides = []; place(); }
  d.raf = requestAnimationFrame(autoScroll);
}

/* ------------------------------ putting it down ------------------------------ */
function release(cancelled) {
  const g = d;
  unlisten();
  d = null;
  settling = true;
  suppressClickUntil = performance.now() + 400;
  document.body.classList.remove('tb-drag');
  g.zone?.classList.remove('drop-target');

  const zone = !cancelled && g.zone ? zones.get(g.zone) : null;
  if (zone) {
    // dropped onto something: the copy sinks into it where it was let go, and the list puts the slot back
    if (g.item.parentNode !== g.home.parent || g.item.nextSibling !== g.home.next) g.home.parent.insertBefore(g.item, g.home.next);
    const sink = reduced() ? null : g.copy.animate([{ transform: 'scale(1.02)', opacity: 1 }, { transform: 'scale(.92)', opacity: 0 }], { duration: 160, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
    finish(g, () => zone.drop(g.id), !!sink);
    if (sink) sink.finished.then(() => g.lift.remove(), () => g.lift.remove());
    return;
  }

  if (cancelled && (g.item.parentNode !== g.home.parent || g.item.nextSibling !== g.home.next)) {
    moveSlot(() => g.home.parent.insertBefore(g.item, g.home.next));
  }

  // what landing here will mean, worked out before the slot is gone
  let commit = null;
  const moved = g.item.parentNode !== g.home.parent || g.item.nextSibling !== g.home.next;
  if (!cancelled && moved) {
    const an = g.item.parentNode?.closest('[data-sort]');
    const a = an && areas.get(an);
    if (a?.commit) {
      let prev = g.item.previousElementSibling, next = g.item.nextElementSibling;
      while (prev && !isItem(prev)) prev = prev.previousElementSibling;
      while (next && !isItem(next)) next = next.nextElementSibling;
      const pos = next ? { beforeId: next.dataset.dragItem } : prev ? { afterId: prev.dataset.dragItem } : {};
      commit = () => a.commit(g.id, { ...pos, same: an === g.origin });
    } else g.home.parent.insertBefore(g.item, g.home.next);
  }

  // settle the copy into the slot: it was let go, so it may overshoot a touch, and its shadow drops away
  const to = g.handle.getBoundingClientRect();
  if (reduced()) { finish(g, commit); return; }
  slides.forEach((s) => s.finish());
  slides = [];
  const from = g.lift.style.transform;
  g.copy.classList.remove('up');
  g.lifted?.cancel();
  g.copy.animate([{ transform: 'scale(1.02)' }, { transform: 'scale(1)' }], SPRING.land);
  const a = g.lift.animate([{ transform: from }, { transform: `translate3d(${to.left}px, ${to.top}px, 0)` }], { ...SPRING.land, fill: 'forwards' });
  a.finished.then(() => finish(g, commit), () => finish(g, commit));
}

/* The slot becomes the task again and the change is written, inside a FLIP so anything that has to move (a
   task re-sorted into its date, a column closing up) glides there. The copy goes in the same frame as the redraw. */
function finish(g, commit, keepLift = false) {
  g.item.classList.remove('drag-ph-item');
  g.handle.classList.remove('drag-ph');
  dragLock.active = false;
  settling = false;
  const pending = dragLock.pending;
  dragLock.pending = false;
  if (commit) { count('drag'); flip(() => { commit(); flush(); }); }
  else if (pending) emit();
  if (!keepLift) g.lift.remove();
}
