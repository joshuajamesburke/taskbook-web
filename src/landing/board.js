/* ---------------------------------------------------------------
   landing/board.js — 03 Board: a card dragged from Backlog to In
   progress, the way the board really does it. The card left behind
   fades to 40% while a solid copy follows the pointer, held where it
   was grabbed; the column under the pointer tints; on the drop the
   card glides from its old place to the end of In progress (moveTask
   appends when nothing is named) and Backlog closes up. The column
   counts and hours are the demo project's real ones.
   --------------------------------------------------------------- */
import { el } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix } from './engine.js';
import { day, boardCard, colHead, topbar, addRow, cursor } from './kit.js';

const sec = document.getElementById('board');
const stage = sec.querySelector('.lp-demo');

const d = (n) => ({ date: day(n) });
const MOVED = { title: 'Write onboarding copy', priority: 2, due: d(3), duration: 180, labels: ['deep'] };
const BACKLOG = [
  { title: 'Migrate existing users to the new flow', priority: 1, due: d(3), duration: 480, blocked: true,
    desc: 'Obviously we need everyone on the new flow before launch. It’s just a data migration.' },
  { title: 'Improve the signup conversion rate', priority: 1, due: d(3), labels: ['deep'] },
  { title: 'Polish the empty states', priority: 2, due: d(3) },
  { title: 'Set up analytics dashboard', priority: 3, duration: 120, labels: ['quick'],
    desc: 'Since we added the progress bar last quarter, activation went up 12%, so instrumentation is what drives activation.' },
  { title: 'Build the onboarding screens', priority: 3, duration: 90 },
  { title: 'Chase legal on the ToS update', priority: 2, due: d(-2), duration: 15, labels: ['waiting', 'email'] },
  { title: 'Think about pricing', priority: 3 },
];
const DOING = [
  { title: 'Finish the onboarding API endpoints', priority: 1, due: d(2), duration: 420, labels: ['deep'],
    desc: 'Signup, verify, profile. Should only take a day or two.' },
  { title: 'Build all the onboarding screens', priority: 1, due: d(3), duration: 600, blocked: true, labels: ['deep'],
    desc: 'Wire up every screen to the new endpoints. We just need to hook them up to what the API returns.' },
];
const REVIEW = [
  { title: 'Launch announcement blog post', priority: 2, due: d(11), duration: 150, blocked: true, labels: ['deep'] },
  { title: 'Ship it', priority: 1, due: d(12), duration: 60, blocked: true },
];
const mins = (ts) => ts.reduce((n, t) => n + (t.duration || 0), 0);

/* ------------------------------ build ------------------------------ */
const src = boardCard(MOVED), dst = boardCard(MOVED);
const srcSlot = el('div', { class: 'lp-slot' }, src);
const dstSlot = el('div', { class: 'lp-slot' }, dst);
const heads = [el('div'), el('div'), el('div')];
const doing = el('div', { class: 'col' }, heads[1], el('div', { class: 'col-body' }, ...DOING.map(boardCard), dstSlot, addRow()));
const copy = boardCard(MOVED);
copy.classList.add('drag-image', 'lp-float');
const flyer = boardCard(MOVED);
flyer.classList.add('lp-float');
const pointer = cursor();
const board = el('div', { class: 'board lp-board' },
  el('div', { class: 'col' }, heads[0], el('div', { class: 'col-body' }, srcSlot, ...BACKLOG.map(boardCard), addRow())),
  doing,
  el('div', { class: 'col' }, heads[2], el('div', { class: 'col-body' }, ...REVIEW.map(boardCard), addRow())),
  el('div', { class: 'col add-col' }, '+ Add section'),
  flyer, copy, pointer);
const app = el('div', { class: 'lp-app' }, topbar({ name: 'Atlas Launch', color: 'tomato', pct: 29, layout: 'board' }), board);
const frame = el('div', { class: 'lp-window lp-crop lp-appframe' }, app);
stage.append(frame);

/* ------------------------------ geometry ------------------------------
   Board-local coordinates, so the zoom on the window doesn't matter. The
   landing slot is measured in the finished layout, then put back. */
let geo = null;
const box = (n) => ({ x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight });
onResize(() => {
  const wide = innerWidth > 900;
  // two full columns and a glimpse of the third, magnified to the width the stage allows
  const z = Math.max(0.5, Math.min(1.1, (frame.clientWidth - 2) / (wide ? 720 : 640)));
  app.style.zoom = z;
  srcSlot.style.height = dstSlot.style.height = '';
  const from = box(src), h = src.offsetHeight;
  srcSlot.style.height = '0px';
  const to = box(dst);
  srcSlot.style.height = '';
  geo = { from, to, h, grab: { x: from.x + 70, y: from.y + 22 }, drop: { x: to.x + 70, y: to.y + 22 } };
  // wide: the window fills the stage; narrow: just enough to see the card land
  frame.style.height = (wide ? innerHeight - 212 : (to.y + to.h + 70) * z) + 'px';
});

const place = (n, x, y, extra = '') => { n.style.transform = `translate(${fix(x, 1)}px, ${fix(y, 1)}px) ${extra}`; };

let counted = '';
scene(sec, (p) => {
  if (!geo) return;
  const { from, to, h, grab, drop } = geo;
  // 0.04–0.12 the pointer arrives · 0.12 press · 0.14–0.6 drag · 0.6 drop: counts change,
  // the card glides to the end of In progress and Backlog closes up (0.6–0.76)
  const dragging = p >= 0.14 && p < 0.6, dropped = p >= 0.6;
  const key = String(dropped);
  if (key !== counted) {
    counted = key;
    const back = dropped ? BACKLOG : [MOVED, ...BACKLOG], now = dropped ? [...DOING, MOVED] : DOING;
    heads[0].replaceChildren(colHead('Backlog', back.length, mins(back)));
    heads[1].replaceChildren(colHead('In progress', now.length, mins(now)));
    heads[2].replaceChildren(colHead('Review', REVIEW.length, mins(REVIEW)));
  }
  src.classList.toggle('lp-press', p >= 0.12 && p < 0.14);
  src.classList.toggle('dragging', dragging);

  // the pointer: in from below right, onto the card, across to In progress, then away
  const m = ease(seg(p, 0.16, 0.58));
  const at = p < 0.14
    ? { x: lerp(grab.x + 260, grab.x, ease(seg(p, 0.04, 0.12))), y: lerp(grab.y + 200, grab.y, ease(seg(p, 0.04, 0.12))) }
    : { x: lerp(grab.x, drop.x, m), y: lerp(grab.y, drop.y, m) - 40 * Math.sin(Math.PI * m) };
  place(pointer, at.x, at.y);
  pointer.style.opacity = fix(seg(p, 0.02, 0.08) * (1 - seg(p, 0.64, 0.72)));

  // the copy under the pointer, held at the point it was grabbed
  copy.style.display = dragging ? '' : 'none';
  if (dragging) { copy.style.width = from.w + 'px'; place(copy, at.x - (grab.x - from.x), at.y - (grab.y - from.y)); }
  doing.classList.toggle('drop-target', dragging && m > 0.45);

  // after the drop the card itself travels from where it was to where it now belongs
  const t = ease(seg(p, 0.6, 0.76));
  // a slot at zero height would still take the column's 8px gap, so it gives that back as it closes
  srcSlot.style.height = dropped ? fix(h * (1 - t), 1) + 'px' : '';
  srcSlot.style.marginBottom = dropped ? fix(-8 * t, 2) + 'px' : '';
  src.style.visibility = dropped ? 'hidden' : '';
  dstSlot.style.height = dropped ? fix(h * t, 1) + 'px' : '0px';
  dstSlot.style.marginBottom = fix(-8 * (1 - (dropped ? t : 0)), 2) + 'px';
  const landed = p >= 0.76;
  dst.style.visibility = landed ? '' : 'hidden';
  flyer.style.display = dropped && !landed ? '' : 'none';
  if (dropped && !landed) { flyer.style.width = from.w + 'px'; place(flyer, lerp(from.x, to.x, t), lerp(from.y, to.y, t)); }
}, { dur: 4400 });
