/* ---------------------------------------------------------------
   landing/list.js — 02 List: Atlas Launch as the app shows it, and a
   task completed the way the app completes one. The box presses in
   and fills, the row holds for its beat, then it leaves and the list
   closes up; the header, counts and the Undo toast follow. Every
   number is what the app shows for the demo project before and after.
   --------------------------------------------------------------- */
import { el, fmtDate } from '../util.js';
import { scene, onResize, seg, ease, fix } from './engine.js';
import { day, taskRow, secHead, pageHead, projectHeader, toast, cursor, fitZoom } from './kit.js';

const sec = document.getElementById('views');
const stage = sec.querySelector('.lp-demo');

const GOAL = 'Ship the new onboarding flow by the 30th. Everyone in the industry is moving to AI-first onboarding and we’ve …';
const health = (done, pct, remaining, finishIn, perDay) => ({
  pct,
  stats: [['Done', `${done}/17`], ['Remaining', remaining], ['Deadline', '12d left'],
    ['Projected finish', fmtDate(day(finishIn)), true], ['Needed / day', perDay]],
  warn: `At the current completion rate this finishes around ${fmtDate(day(finishIn))} — ${finishIn - 12} days past the deadline. Either the scope or the date has to move.`,
});
const BEFORE = health(5, 29, '52h 15m', 51, '4h 21m');
const AFTER = health(6, 35, '47h 15m', 39, '3h 56m');

const due = { date: day(3) };
const ROWS = [
  { title: 'Write onboarding copy', priority: 2, due, duration: 180, labels: ['deep'] },
  { title: 'Migrate existing users to the new flow', priority: 1, due, duration: 480, waitingOn: 1, energy: 'deep',
    desc: 'Obviously we need everyone on the new flow before launch. It’s just a data migration.' },
  { title: 'Improve the signup conversion rate', priority: 1, due, labels: ['deep'] },
  { title: 'Polish the empty states', priority: 2, due },
  { title: 'Set up analytics dashboard', priority: 3, duration: 120, labels: ['quick'],
    desc: 'Since we added the progress bar last quarter, activation went up 12%, so instrumentation is what drives activation.' },
];

/* ------------------------------ build ------------------------------ */
const head = el('div'), card = el('div'), group = el('div');
const rows = ROWS.map(taskRow);
const polish = rows[3];
const leaving = el('div', { class: 'lp-land' }, polish);
const page = el('div', { class: 'page lp-page' }, head, card,
  el('div', { class: 'sec' }, group, el('div', { class: 'sec-body' }, rows[0], rows[1], rows[2], leaving, rows[4])));
const done = toast('Completed “Polish the empty states”');
const frame = el('div', { class: 'lp-window lp-crop' }, page, done);
const pointer = cursor();
stage.append(frame, pointer);

const check = polish.querySelector('.check');
let rowH = 0, target = null;
onResize(() => {
  const wide = innerWidth > 900;
  // the whole of the row being ticked, and a glimpse of the one that will move up into its place
  fitZoom(frame, page, polish, { width: wide ? 640 : frame.clientWidth, peek: 56, avail: wide ? innerHeight - 212 : Infinity, max: wide ? 1.25 : 1 });
  rowH = polish.offsetHeight;
  target = null;
});

/** Where the pointer rests on the checkbox, in the stage's own coordinates. */
function aim() {
  if (!target) {
    const s = stage.getBoundingClientRect(), c = check.getBoundingClientRect();
    target = { x: c.left - s.left + c.width * 0.55, y: c.top - s.top + c.height * 0.5, w: s.width };
  }
  return target;
}

let state = '';
scene(sec, (p) => {
  // 0.08–0.22 the pointer arrives · 0.24 press · 0.27 the box fills · 0.45 the beat ends:
  // the numbers change and the row leaves (0.45–0.58) · 0.47–0.9 the toast
  const ticked = p >= 0.27, gone = p >= 0.45;
  const key = `${ticked}|${gone}`;
  if (key !== state) {
    state = key;
    const h = gone ? AFTER : BEFORE;
    head.replaceChildren(pageHead('Atlas Launch', gone ? 11 : 12, `${GOAL} · Deadline ${fmtDate(day(12))}`));
    card.replaceChildren(projectHeader(h));
    group.replaceChildren(secHead('Backlog', gone ? 7 : 8));
    polish.classList.toggle('completing', ticked);
    check.classList.toggle('on', ticked);
  }
  polish.classList.toggle('lp-hover', p >= 0.18 && !gone);
  check.classList.toggle('lp-press', p >= 0.24 && p < 0.27);

  const out = ease(seg(p, 0.45, 0.58));
  leaving.style.height = rowH ? fix(rowH * (1 - out), 1) + 'px' : '';
  leaving.style.opacity = fix(1 - seg(p, 0.45, 0.53));

  const t = aim();
  const arrive = ease(seg(p, 0.08, 0.22)), away = ease(seg(p, 0.5, 0.64));
  pointer.style.transform = `translate(${fix(t.x + (t.w - t.x) * 0.55 * (1 - arrive) + 60 * away)}px, ${fix(t.y + 120 * (1 - arrive) + 40 * away)}px)`;
  pointer.style.opacity = fix(seg(p, 0.04, 0.1) * (1 - seg(p, 0.5, 0.6)));

  const shown = seg(p, 0.47, 0.52) * (1 - seg(p, 0.88, 0.92));
  done.style.opacity = fix(shown);
  done.style.transform = `translate(-50%, ${fix((1 - seg(p, 0.47, 0.52)) * 8)}px)`;
}, { dur: 4200 });
