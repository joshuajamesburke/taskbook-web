/* ---------------------------------------------------------------
   landing/cal.js — 04 Calendar: the week view, with a time block
   moved to another day and then made longer, as calendar.js does it.

   The block follows the pointer 1:1 (across days too) while its label
   shows the 15-minute slot it will land in; let go and it settles there
   with the app's little overshoot, the day totals change and the toast
   says what happened. Then the bottom edge is pulled down the same way.
   Busy blocks are what Google Calendar's free/busy shows: times only.
   The week is the visitor's next working week, so every day is ahead.
   --------------------------------------------------------------- */
import { el, fmtDate, fmtTime, fmtDur, minToHhmm, addDays, startOfWeek, today } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix, settle } from './engine.js';
import { topbar, toast, cursor, weekGrid, calToolbar } from './kit.js';

const sec = document.getElementById('calendar');
const stage = sec.querySelector('.lp-demo');

const H0 = 8, H1 = 17;
const MON0 = addDays(startOfWeek(today(), 1), 7);
const DAYS = Array.from({ length: 7 }, (_, i) => addDays(MON0, i));
const TUE = 1, WED = 2, THU = 3, FRI = 4;
const hm = (h, m = 0) => h * 60 + m;
const snap = (m) => Math.round(m / 15) * 15;

// [day, start, end, title, priority, sessions label]
const BLOCKS = [
  [0, hm(9), hm(10, 30), 'Finish the onboarding API endpoints', 1, ''],
  [WED, hm(10, 15), hm(12), 'Build all the onboarding screens', 1, ' (1/2)'],
  [FRI, hm(9), hm(11), 'Build all the onboarding screens', 1, ' (2/2)'],
];
const BUSY = [[0, hm(11), hm(12)], [WED, hm(9), hm(10)], [FRI, hm(12), hm(13, 30)]];
const MOVE = { from: THU, to: TUE, s: hm(12), len: 90, grow: 30 };

/* ------------------------------ build ------------------------------ */
const wk = weekGrid({ days: DAYS, h0: H0, h1: H1 });
const { grid, layers, y, PX } = wk;
const label = (s, e) => wk.span(s, e);
for (const [d, s, e, title, p, extra] of BLOCKS) layers[d].append(wk.block(s, e, title, p, extra));
for (const [d, s, e] of BUSY) layers[d].append(wk.busy(s, e));
const moving = wk.block(MOVE.s, MOVE.s + MOVE.len, 'Write onboarding copy', 2);
layers[MOVE.from].append(moving);
const bm = moving.querySelector('.bm');
const page = el('div', { class: 'cal page wide lp-calpage' }, calToolbar(DAYS), grid);
const pointer = cursor();
const moved = toast(`Moved to ${fmtDate(DAYS[MOVE.to])}, ${fmtTime(minToHhmm(hm(9)))}`);
const grown = toast(label(hm(9), hm(11)));
const app = el('div', { class: 'lp-app' }, topbar({ name: 'Atlas Launch', color: 'tomato', pct: 29, layout: 'calendar' }), page);
const frame = el('div', { class: 'lp-window lp-crop lp-appframe' }, app, moved, grown);
stage.append(frame);
grid.append(pointer);

/* ------------------------------ geometry ------------------------------
   Day layers sit over their columns from measured cell positions, exactly as
   placeBlocks() does; everything below is in grid-local pixels. */
let geo = null;
onResize(() => {
  const wide = innerWidth > 900;
  // Monday to Friday in view, with the weekend running off the edge as on a real screen
  const z = Math.max(0.5, Math.min(1.1, (frame.clientWidth - 2) / (wide ? 860 : 560)));
  app.style.zoom = z;
  geo = wk.measure();
  frame.style.height = wide ? innerHeight - 212 + 'px' : '';
});

const loads = (p) => {
  const movedIn = p >= 0.5, grownIn = p >= 0.82;
  return DAYS.map((d, i) => {
    let m = BLOCKS.filter((b) => b[0] === i).reduce((n, b) => n + b[2] - b[1], 0);
    const wob = movedIn ? (i === MOVE.to ? MOVE.len + (grownIn ? MOVE.grow : 0) : 0) : (i === MOVE.from ? MOVE.len : 0);
    return m + wob;
  });
};
scene(sec, (p) => {
  wk.drawHeads(loads(p));
  if (!geo) return;
  const { cols } = geo;
  const dx = cols[MOVE.to].x - cols[MOVE.from].x;
  const grab = { x: cols[MOVE.from].x + 46, y: y(MOVE.s) + 18 };

  // 0.04–0.12 arrive · 0.14–0.5 move (1:1) · 0.5–0.56 settle · 0.56–0.6 to the bottom edge
  // · 0.62–0.82 pull it down · 0.82–0.88 settle
  const mv = ease(seg(p, 0.14, 0.5));
  const rawShift = lerp(0, y(hm(9)) - y(MOVE.s) + 7, mv);          // let go a few pixels off the slot
  const rawX = lerp(0, dx, mv);
  const st = settle(seg(p, 0.5, 0.56));
  const top0 = y(MOVE.s);
  let top = top0 + rawShift, shiftX = rawX;
  if (p >= 0.5) { top = lerp(top0 + y(hm(9)) - y(MOVE.s) + 7, y(hm(9)), st); shiftX = dx; }
  const startMin = p >= 0.5 ? hm(9) : snap(MOVE.s + rawShift / PX);

  const gr = ease(seg(p, 0.62, 0.82));
  const rawLen = MOVE.len + lerp(0, MOVE.grow + 4, gr);              // pulled a little past the slot
  const len = p >= 0.82 ? lerp(MOVE.len + MOVE.grow + 4, MOVE.len + MOVE.grow, settle(seg(p, 0.82, 0.88))) : rawLen;
  const shownLen = p >= 0.82 ? MOVE.len + MOVE.grow : snap(MOVE.len + lerp(0, MOVE.grow + 4, gr));

  moving.style.transform = shiftX ? `translateX(${fix(shiftX, 1)}px)` : '';
  moving.style.top = fix(top, 1) + 'px';
  moving.style.height = fix(Math.max(15, len * PX - 2), 1) + 'px';
  bm.textContent = label(startMin, startMin + shownLen);
  moving.classList.toggle('dragging', (p >= 0.14 && p < 0.5) || (p >= 0.62 && p < 0.82));
  moving.classList.toggle('lp-hover', p >= 0.56 && p < 0.62);

  // the pointer rides along: on the body for the move, on the bottom edge for the resize
  let px, py;
  if (p < 0.14) { const a = ease(seg(p, 0.04, 0.12)); px = lerp(grab.x + 220, grab.x, a); py = lerp(grab.y + 160, grab.y, a); }
  else if (p < 0.56) { px = grab.x + rawX; py = grab.y + (p >= 0.5 ? y(hm(9)) - y(MOVE.s) + 7 : rawShift); }
  else {
    const edge = { x: cols[MOVE.to].x + 70, y: y(hm(9)) + len * PX - 6 };
    const a = ease(seg(p, 0.56, 0.6));
    px = lerp(grab.x + dx, edge.x, a); py = lerp(grab.y + y(hm(9)) - y(MOVE.s) + 7, edge.y, a);
  }
  pointer.kind(p >= 0.58 && p < 0.86 ? 'resize' : 'arrow');
  pointer.style.transform = `translate(${fix(px - 4, 1)}px, ${fix(geo.top + py - 4, 1)}px)`;   // layers start below the day headers
  pointer.style.opacity = fix(seg(p, 0.02, 0.08) * (1 - seg(p, 0.88, 0.94)));

  const show = (n, a, b, c, d) => { const o = seg(p, a, b) * (1 - seg(p, c, d)); n.style.opacity = fix(o); n.style.transform = `translate(-50%, ${fix((1 - seg(p, a, b)) * 8)}px)`; };
  show(moved, 0.51, 0.55, 0.66, 0.7);
  show(grown, 0.83, 0.87, 0.94, 0.98);                       // gone before the end, where reduced motion holds it
}, { dur: 5200 });
