/* ---------------------------------------------------------------
   landing/autoblock.js — 05 Auto time-block, as the app does it.

   The week has five tasks due and no time set, so the calendar shows its
   unscheduled strip. Auto time-block opens Assist and runs /timeblock:
   a moment of "Fitting the work in", then the change card, while the
   blocks appear on the calendar and the strip goes. The placements are
   the app's own scheduler run on this exact week (schedule.js
   planSchedule, with these meetings as Google busy time): long work is
   split into sessions, deep work takes the mornings, and nothing lands
   on a meeting or lunch.
   --------------------------------------------------------------- */
import { el, fmtDate, fmtTime, fmtDur, minToHhmm, addDays, startOfWeek, today } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix } from './engine.js';
import { topbar, cursor, weekGrid, calToolbar, assistPanel, userMsg, botMsg, changeCard } from './kit.js';

const sec = document.getElementById('autoblock');
const stage = sec.querySelector('.lp-demo');

const MON0 = addDays(startOfWeek(today(), 1), 7);
const DAYS = Array.from({ length: 7 }, (_, i) => addDays(MON0, i));
const hm = (h, m = 0) => h * 60 + m;

const TASKS = [
  ['Write onboarding copy', 2, 180], ['Set up analytics dashboard', 3, 120], ['Pull Q3 numbers from the warehouse', 2, 90],
  ['Reply to Sam about the contract', 2, 15], ['Book dentist appointment', 3, 10],
];
const BUSY = [[0, hm(14), hm(15)], [1, hm(11), hm(12)], [2, hm(9), hm(10)], [3, hm(13), hm(14)], [4, hm(10), hm(11, 30)]];
// planSchedule's output for this week, in the order it returns blocks: [day, start, end, title, priority, session]
const PLAN = [
  [0, hm(9), hm(10, 30), 'Pull Q3 numbers from the warehouse', 2, ''],
  [0, hm(10, 40), hm(12, 10), 'Write onboarding copy', 2, ' (1/3)'],
  [0, hm(13, 15), hm(13, 50), 'Write onboarding copy', 2, ' (2/3)'],
  [1, hm(9), hm(9, 55), 'Write onboarding copy', 2, ' (3/3)'],
  [0, hm(15, 55), hm(16, 10), 'Reply to Sam about the contract', 2, ''],
  [0, hm(16, 20), hm(16, 30), 'Book dentist appointment', 3, ''],
  [1, hm(10, 5), hm(10, 50), 'Set up analytics dashboard', 3, ' (1/2)'],
  [2, hm(10, 10), hm(11, 25), 'Set up analytics dashboard', 3, ' (2/2)'],
];
const trim = (s, n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ------------------------------ build ------------------------------ */
const wk = weekGrid({ days: DAYS, h0: 8, h1: 17 });
for (const [d, s, e] of BUSY) wk.layers[d].append(wk.busy(s, e));
const placed = PLAN.map(([d, s, e, title, p, extra]) => { const b = wk.block(s, e, title, p, extra); wk.layers[d].append(b); return b; });

const strip = el('div', { class: 'unsched' },
  el('span', { class: 'unsched-note' }, `${TASKS.length} due in this range with no time set — drag one onto the grid, or let the assistant place them all.`),
  ...TASKS.map(([title, p, min]) => el('span', { class: `chip draggable p${p}` }, trim(title),
    el('span', { class: 'muted' }, ' · ' + fmtDur(min)))));

const toolbar = calToolbar(DAYS);
const button = toolbar.querySelector('.btn.assist');
const page = el('div', { class: 'cal page wide lp-calpage' }, toolbar, strip, wk.grid);
const bar = el('div');
const main = el('div', { class: 'lp-main' }, bar, page);
const ai = assistPanel({ chips: ['Time-block my week', 'Review plan', 'What’s overloaded?'] });
const pointer = cursor();
const app = el('div', { class: 'lp-app lp-hasai' }, main, ai.panel, pointer);
const frame = el('div', { class: 'lp-window lp-crop lp-appframe' }, app);
stage.append(frame);

const sent = userMsg('/timeblock');
const thinking = botMsg({ thinking: 'Fitting the work in' });
const days = new Set(PLAN.map((b) => b[0])).size;
const total = PLAN.reduce((n, b) => n + b[2] - b[1], 0);
const answer = botMsg({
  hl: `Time-blocked ${TASKS.length} tasks`, text: ` across ${days} days.`,
  card: changeCard({
    from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(total),
    items: PLAN.map(([d, s, , title]) => `${trim(title)} · ${fmtDate(DAYS[d], { weekday: false })} ${fmtTime(minToHhmm(s))}`),
  }),
});
ai.thread.append(sent, thinking, answer);

let geo = null, z = 1, at = null;
onResize(() => {
  const wide = innerWidth > 900;
  z = Math.max(0.45, Math.min(1, (frame.clientWidth - 2) / (wide ? 960 : 900)));
  app.style.zoom = z;
  const h = wide ? innerHeight - 212 : 640;
  frame.style.height = h + 'px';
  app.style.height = h / z + 'px';                     // the panel runs the full height of the window, as it does in the app
  geo = wk.measure();
  at = null;
});

const loads = (on) => DAYS.map((d, i) => (on ? PLAN.filter((b) => b[0] === i).reduce((n, b) => n + b[2] - b[1], 0) : 0));

let shown = '';
scene(sec, (p) => {
  // 0.06–0.16 pointer to the button · 0.17 press · 0.19 Assist opens · 0.22 "/timeblock", thinking
  // · 0.3 the plan lands: blocks appear, the strip goes, the change card arrives
  const open = p >= 0.19, run = p >= 0.22, done = p >= 0.3;
  const key = `${open}|${done}`;
  if (key !== shown) {
    shown = key;
    bar.replaceChildren(topbar({ name: 'Upcoming', glyph: 'calendarDays', layout: 'calendar', assistOn: open }));
    wk.drawHeads(loads(done));
  }
  strip.hidden = done;
  placed.forEach((b) => { b.style.opacity = fix(seg(p, 0.3, 0.33)); });
  button.classList.toggle('lp-press', p >= 0.17 && p < 0.19);

  // Assist slides in from the right edge and the page makes room for it
  const slide = ease(seg(p, 0.19, 0.27));
  ai.panel.style.transform = `translateX(${fix(24 * (1 - slide))}px)`;
  ai.panel.style.opacity = fix(slide);
  ai.panel.style.visibility = open ? '' : 'hidden';
  // the page makes room so the button that was pressed stays beside the panel; the topbar's
  // right end simply goes under it, rather than being squeezed past readability
  page.style.paddingRight = fix(20 + 440 * ease(seg(p, 0.19, 0.23)), 1) + 'px';
  sent.hidden = !run;
  thinking.hidden = !run || done;
  answer.hidden = !done;
  answer.style.opacity = fix(seg(p, 0.3, 0.33));

  // the pointer goes to the button, presses it, and leaves it to work
  if (!at) {
    const a = app.getBoundingClientRect(), r = button.getBoundingClientRect();
    at = { x: (r.left - a.left) / z + r.width / z * 0.5, y: (r.top - a.top) / z + r.height / z * 0.6 };
  }
  const go = ease(seg(p, 0.06, 0.16));
  pointer.style.transform = `translate(${fix(lerp(at.x - 180, at.x, go))}px, ${fix(lerp(at.y + 260, at.y, go))}px)`;
  pointer.style.opacity = fix(seg(p, 0.04, 0.08) * (1 - seg(p, 0.2, 0.24)));
}, { dur: 4000 });
