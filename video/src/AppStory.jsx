/* ---------------------------------------------------------------
   AppStory.jsx — the app's half of the ad: one week planned in
   Taskbook, from a brain dump to a time-blocked calendar and back.

   It is the landing page's "Plan your week" (src/landing/week.js),
   told for a camera: the same dump, the same two questions, the same
   project and tasks, and the blocks planSchedule gave for that week,
   drawn with kit.js so every row, card and button is the app's own
   markup under the app's own CSS. The ad cuts away to title cards
   between beats, so the story runs on its own clock (`t`, seconds),
   which each <Sequence> starts where the last one stopped.

   The questions and replies are a model's, so in the app they vary;
   the cards, the strip, the sentences and the placements are the
   app's. If week.js changes its data, change it here too.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { el, fmtDate, fmtTime, fmtDur, minToHhmm, addDays, startOfWeek, today } from '../../src/util.js';
import {
  topbar, cursor, weekGrid, calToolbar, assistPanel, userMsg, botMsg, changeCard, actionCard, questionCard, drawnField,
} from '../../src/landing/kit.js';
import { useDom } from './useDom.js';
import { seg, lerp, ease, inOut, land, fix } from './motion.js';

/* ------------------------------ the week (week.js) ------------------------------ */
const MON0 = addDays(startOfWeek(today(), 1), 7);
const DAYS = Array.from({ length: 7 }, (_, i) => addDays(MON0, i));
const THU = 3;
const hm = (h, m = 0) => h * 60 + m;
const trim = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

const DUMP = 'presentation next friday, need slides and a practice run. report due thursday, about half done. renew passport, call mom';
const QUESTIONS = [
  { header: 'Slides', question: 'How long will the slides take?', options: ['About 2 hours', 'Half a day', 'A full day'] },
  { header: 'Practice run', question: 'When should the practice run be?', options: ['Thursday afternoon', 'Friday morning'] },
];
const PICKS = [1, 0];
const PROJECT = 'Friday presentation';
const TASKS = [
  ['Build the presentation slides', 2, 240, THU, null, PROJECT],
  ['Practice run', 4, 45, THU, '15:00', PROJECT],
  ['Finish the report', 2, 120, THU, null, null],
  ['Renew passport', 4, 30, null, null, null],
  ['Call mom', 4, 15, null, null, null],
];
const BUSY = [[0, hm(15), hm(16)], [1, hm(11), hm(12)], [2, hm(14), hm(15)], [3, hm(9), hm(10)], [4, hm(14), hm(15)]];
const PLAN = [
  [0, hm(9), hm(10, 20), 'Build the presentation slides', 2, ' (1/3)'],
  [0, hm(10, 30), hm(11, 50), 'Build the presentation slides', 2, ' (2/3)'],
  [0, hm(13, 15), hm(14, 35), 'Build the presentation slides', 2, ' (3/3)'],
  [1, hm(9), hm(10), 'Finish the report', 2, ' (1/2)'],
  [2, hm(9), hm(10), 'Finish the report', 2, ' (2/2)'],
  [0, hm(16, 10), hm(16, 40), 'Renew passport', 4, ''],
  [0, hm(12), hm(12, 15), 'Call mom', 4, ''],
];
const PH = 'Ask about your tasks, or tell me what to change…';

/* ------------------------------ the story's clock, in seconds ------------------------------ */
export const S = {
  type0: 0.3, type1: 3.15, send: 3.85, ask: 5.0,
  pick1: 7.55, pick2: 8.35, cont: 9.15, answer: 10.2,
  press: 13.95, run: 14.05, done: 14.7,
  undo: 20.1,
};
/** Where the ad cuts away to a card: [story start, story end] for each stretch of the app. */
export const PARTS = [[0, 3.5], [3.5, 6.7], [6.7, 12.9], [12.9, 19.1], [19.1, 22.3]];
/** Presses, for the clicks on the soundtrack. */
export const PRESSES = [S.send, S.pick1, S.pick2, S.cont, S.press, S.undo];

// the pointer: [from, to, leaving at, arriving at], in stretches when it is on screen
const LEGS = [
  ['in', 'opt1', 6.85, 7.4], ['opt1', 'opt2', 7.72, 8.2], ['opt2', 'cont', 8.55, 9.0],
  ['in', 'button', 13.15, 13.8],
  ['in', 'undo', 19.3, 19.95],
];
const SHOWN = [[6.75, 9.55], [13.0, 14.45], [19.15, 20.75]];

/* ------------------------------ typing, as people type ------------------------------ */
const rand = (i) => { const x = Math.sin(i * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x); };
const KEYS = (() => {
  const w = [...DUMP].map((ch, i) => {
    let d = 0.65 + 0.7 * rand(i);
    if (ch === ' ') d *= 1.25;
    if (/[,.]/.test(DUMP[i - 1] || '')) d += 2.4;          // a breath after each thought
    return d;
  });
  const total = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  return w.map((d) => (acc += d) / total);
})();
const typedBy = (t) => {
  const k = seg(t, S.type0, S.type1);
  let n = 0;
  while (n < KEYS.length && KEYS[n] <= k) n++;
  return n;
};
const lastKeyAt = (t) => {
  const n = typedBy(t);
  return n ? S.type0 + KEYS[n - 1] * (S.type1 - S.type0) : -1;
};

/* ------------------------------ build ------------------------------ */
// chat.js describe(), line for line
const line = ([title, p, min, d, time, project]) => ({
  verb: 'Add', text: title,
  meta: [d == null ? null : [fmtDate(DAYS[d]), time ? fmtTime(time) : null].filter(Boolean).join(', '),
    p < 4 ? `P${p}` : null, fmtDur(min), project ? '#' + project : null].filter(Boolean).join(' · '),
});

function build() {
  const wk = weekGrid({ days: DAYS, h0: 8, h1: 18 });
  for (const [d, s, e] of BUSY) wk.layers[d].append(wk.busy(s, e));
  const practice = wk.block(hm(15), hm(15, 45), 'Practice run', 4);
  practice.classList.add('ghost');
  wk.layers[THU].append(practice);
  const placed = PLAN.map(([d, s, e, title, p, extra]) => { const b = wk.block(s, e, title, p, extra); wk.layers[d].append(b); return b; });

  const dated = TASKS.filter(([, , , d, time]) => d != null && !time);
  const strip = el('div', { class: 'unsched' },
    el('span', { class: 'unsched-note' }, `${dated.length} due in this range with no time set — drag one onto the grid, or let the assistant place them all.`),
    ...dated.map(([title, p, min]) => el('span', { class: `chip draggable p${p}` }, trim(title, 34), el('span', { class: 'muted' }, ' · ' + fmtDur(min)))));
  const toolbar = calToolbar(DAYS);
  const button = toolbar.querySelector('.btn.assist');
  const main = el('div', { class: 'lp-main' },
    topbar({ name: 'Upcoming', glyph: 'calendarDays', layout: 'calendar', assistOn: true }),
    el('div', { class: 'cal page wide lp-calpage' }, toolbar, strip, wk.grid));

  const ai = assistPanel({ chips: ['Time-block my week', 'Review plan', 'What’s overloaded?'] });
  const field = drawnField(ai);
  const caret = ai.panel.querySelector('.lp-caret');
  const send = ai.box.querySelector('.btn.accent-fill');

  const empty = el('div', { class: 'ai-empty' }, el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
    el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'));
  const sent = userMsg(DUMP);
  const think1 = botMsg({ thinking: 'Thinking' });
  const qCard = questionCard({ questions: QUESTIONS });
  const asked = botMsg({ text: 'Two quick questions, so this fits:', card: qCard });
  const think2 = botMsg({ thinking: 'Thinking' });
  const made = botMsg({
    text: 'Set up Friday’s presentation as a project, with the practice run on Thursday afternoon. The report and errands are in your Inbox.',
    card: actionCard({ status: 'applied', actions: [{ verb: 'Create project', text: PROJECT, meta: '' }, ...TASKS.map(line)], summary: 'added 5, created 1 project' }),
  });
  const run = userMsg('/timeblock');
  const think3 = botMsg({ thinking: 'Fitting the work in' });
  const change = {
    from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(PLAN.reduce((n, b) => n + b[2] - b[1], 0)),
    items: PLAN.map(([d, s, , title]) => `${trim(title, 34)} · ${fmtDate(DAYS[d], { weekday: false })} ${fmtTime(minToHhmm(s))}`),
  };
  const blockedCard = changeCard(change);
  const undoneCard = changeCard({ ...change, undone: true });
  const blocked = botMsg({
    hl: `Time-blocked ${new Set(PLAN.map((b) => b[3])).size} tasks`, text: ` across ${new Set(PLAN.map((b) => b[0])).size} days.`,
    card: blockedCard,
  });
  ai.thread.append(empty, sent, think1, asked, think2, made, run, think3, blocked);

  const pointer = cursor();
  const app = el('div', { class: 'lp-app lp-hasai lp-heroapp' }, main, ai.panel, pointer);
  const win = el('div', { class: 'tb-window lp-shot' }, app);
  const root = el('div', { style: { position: 'absolute', inset: '0' } }, win);
  return {
    root, win, app, wk, placed, practice, strip, button, ai, field, caret, send,
    empty, sent, think1, asked, qCard, think2, made, run, think3, blocked, blockedCard, undoneCard,
    madeRows: [...made.querySelectorAll('.change-list li')], blockedRows: [...blocked.querySelectorAll('.change-list li')],
    pointer, z: 1, spots: null, cardKey: '',
  };
}

/* ------------------------------ draw: everything from `t` ------------------------------ */
const appear = (node, t, at) => {
  const k = seg(t, at, at + 0.3);
  node.style.opacity = fix(ease(k));
  node.style.transform = k < 1 ? `translateY(${fix(8 * (1 - ease(k)))}px)` : '';
};
const press = (node, t, at, cls = 'lp-press') => node?.classList.toggle(cls, t >= at - 0.14 && t < at + 0.02);
const placeAt = (i) => S.done + 0.15 + i * 0.16;
const goneAt = (i) => S.undo + 0.12 + (PLAN.length - 1 - i) * 0.05;

function state(c, t) {
  /* the question card: asking, one picked and on to the next, both picked, then answered */
  const answered = t >= S.cont;
  const picks = [t >= S.pick1 ? PICKS[0] : undefined, t >= S.pick2 ? PICKS[1] : undefined];
  const key = answered ? 'done' : picks.join();
  if (key !== c.cardKey) {
    c.cardKey = key;
    const next = answered
      ? questionCard({ questions: QUESTIONS, answers: QUESTIONS.map((q, i) => q.options[PICKS[i]]) })
      : questionCard({ questions: QUESTIONS, step: t >= S.pick1 ? 1 : 0, picks });
    c.qCard.replaceWith(next);
    c.qCard = next;
  }
  const undone = t >= S.undo;
  const want = undone ? c.undoneCard : c.blockedCard;
  if (!want.isConnected) (undone ? c.blockedCard : c.undoneCard).replaceWith(want);

  /* the thread */
  c.empty.hidden = t >= S.send;
  c.sent.hidden = t < S.send;
  c.think1.hidden = t < S.send || t >= S.ask;
  c.asked.hidden = t < S.ask;
  c.think2.hidden = t < S.cont || t >= S.answer;
  c.made.hidden = t < S.answer;
  c.run.hidden = t < S.run;
  c.think3.hidden = t < S.run || t >= S.done;
  c.blocked.hidden = t < S.done;
  appear(c.sent, t, S.send);
  appear(c.asked, t, S.ask); appear(c.made, t, S.answer); appear(c.blocked, t, S.done);
  c.madeRows.forEach((li, i) => appear(li, t, S.answer + 0.2 + i * 0.08));
  c.blockedRows.forEach((li, i) => appear(li, t, S.done + 0.2 + i * 0.08));
  // the dots pulse as app.css's `pulse` does: 1.2s, each a beat behind the one before
  for (const m of [c.think1, c.think2, c.think3]) {
    m.querySelectorAll('.dots i').forEach((d, i) => {
      d.style.opacity = fix(0.25 + 0.75 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t - i * 0.15) / 1.2)));
    });
  }
  // aipanel.js draw(): the end while it thinks, an answer's question at the top once it lands
  const view = t >= S.done ? c.run : t >= S.run ? 'end' : t >= S.answer ? c.made : t >= S.cont ? 'end' : null;
  c.ai.thread.scrollTop = view === 'end' ? c.ai.thread.scrollHeight : view ? view.offsetTop - 8 : 0;

  /* the composer: the dump as it comes out */
  const n = t < S.send ? typedBy(t) : 0;
  c.field.set(DUMP.slice(0, n), PH);
  const typing = t < S.send && t - lastKeyAt(t) < 0.45;
  c.caret.style.opacity = typing ? 1 : ((t % 1.06) < 0.53 ? 1 : 0);
  press(c.send, t, S.send, 'lp-pressed');

  /* the calendar: the practice run and the strip come with the tasks, the blocks with /timeblock, and Undo takes them back */
  c.wk.measure();
  const loads = DAYS.map(() => 0);
  c.placed.forEach((b, i) => {
    const kin = seg(t, placeAt(i), placeAt(i) + 0.5);
    const kout = seg(t, goneAt(i), goneAt(i) + 0.25);
    b.hidden = kin <= 0 || kout >= 1;
    b.style.opacity = fix(Math.min(1, kin * 3) * (1 - ease(kout)));
    b.style.transform = `translateY(${fix(-14 * (1 - land(kin)) - 6 * ease(kout))}px)`;
    if (t >= placeAt(i) + 0.1 && t < goneAt(i) + 0.1) loads[PLAN[i][0]] += PLAN[i][2] - PLAN[i][1];
  });
  c.wk.drawHeads(loads);
  c.practice.style.opacity = fix(seg(t, S.answer, S.answer + 0.3));
  const k = t < S.answer ? 0
    : t < S.done ? seg(t, S.answer, S.answer + 0.3)
      : t < S.undo ? 1 - ease(seg(t, S.done, S.done + 0.3))
        : ease(seg(t, S.undo + 0.45, S.undo + 0.75));
  c.strip.hidden = k <= 0;
  if (!c.stripH) { c.strip.hidden = false; c.strip.style.maxHeight = ''; c.stripH = c.strip.offsetHeight; c.strip.hidden = k <= 0; }
  Object.assign(c.strip.style, {
    overflow: 'hidden', maxHeight: fix(c.stripH * k) + 'px', opacity: fix(k),
    marginBottom: fix(16 * k) + 'px', paddingTop: fix(12 * k) + 'px', paddingBottom: fix(12 * k) + 'px',
  });
  press(c.button, t, S.press);

  /* presses in the thread */
  if (!answered) {
    press(c.qCard.querySelectorAll('.ask-opt')[t < S.pick1 ? PICKS[0] : PICKS[1]], t, t < S.pick1 ? S.pick1 : S.pick2);
    press(c.qCard.querySelector('.ask-f .btn.accent-fill'), t, S.cont, 'lp-pressed');
  }
  press(c.blockedCard.querySelectorAll('.change-f .btn')[1], t, S.undo);
}

/** A node's box in the window's own (unscaled) pixels. */
function rectIn(c, node) {
  const R = c.win.getBoundingClientRect(), r = node.getBoundingClientRect();
  return { x: (r.left - R.left) / c.z, y: (r.top - R.top) / c.z, w: r.width / c.z, h: r.height / c.z };
}
/** Where the pointer goes to press something: a little in from its left, just below its middle. */
function target(c, node) {
  const r = rectIn(c, node);
  return { x: r.x + Math.min(60, r.w / 2), y: r.y + r.h * 0.62 };
}
/** The pointer's targets, measured once in the state each is pressed in, so no frame depends on another. */
function calibrate(c) {
  const at = (t, pick) => { state(c, t); return target(c, pick()); };
  c.spots = {
    opt1: at(S.pick1 - 0.01, () => c.qCard.querySelectorAll('.ask-opt')[PICKS[0]]),
    opt2: at(S.pick2 - 0.01, () => c.qCard.querySelectorAll('.ask-opt')[PICKS[1]]),
    cont: at(S.cont - 0.01, () => c.qCard.querySelector('.ask-f .btn.accent-fill')),
    button: at(S.press - 0.01, () => c.button),
    undo: at(S.undo - 0.01, () => c.blockedCard.querySelectorAll('.change-f .btn')[1]),
  };
  // and what the camera holds on: cards that change height when answered or undone would jerk it
  const mid = (t, node) => { state(c, t); const r = rectIn(c, node); return { fx: r.x + r.w / 2, fy: r.y + r.h / 2 }; };
  c.held = { asked: mid(S.pick1 - 0.01, c.asked), blocked: mid(S.undo - 0.01, c.blocked) };
}

/* ------------------------------ the camera ------------------------------ */
// It never shows past the window's edge while it is close in; pulled right back, the window floats on the paper.
const W = 1920, H = 1080;
function clampCam({ fx, fy, z }) {
  const hw = W / 2 / z, hh = H / 2 / z;
  return {
    fx: 1280 >= 2 * hw ? Math.min(1280 - hw, Math.max(hw, fx)) : 640,
    fy: 800 >= 2 * hh ? Math.min(800 - hh, Math.max(hh, fy)) : 400,
    z,
  };
}
const mix = (a, b, k) => ({ fx: lerp(a.fx, b.fx, k), fy: lerp(a.fy, b.fy, k), z: lerp(a.z, b.z, k) });
const FULL = { fx: 640, fy: 400, z: 1.28 };
const PANEL = { fx: 640, fy: 400, z: 1.5 };
const CAL = { fx: 600, fy: 420, z: 1.6 };

function camera(c, t) {
  const on = (node, z) => { const r = rectIn(c, node); return clampCam({ fx: r.x + r.w / 2, fy: r.y + r.h / 2, z }); };
  // the composer grows upward as the dump wraps, so the camera keeps to its foot, which stays put
  const foot = (z) => { const r = rectIn(c, c.ai.box); return clampCam({ fx: r.x + r.w / 2, fy: r.y + r.h - 70, z }); };
  if (t < PARTS[0][1]) return foot(lerp(2.85, 3.05, inOut(seg(t, 0, 3.5))));
  if (t < PARTS[1][1]) {
    const k = inOut(seg(t, 3.6, 4.6));
    return clampCam(mix(foot(2.4), { ...PANEL, fy: 460 }, k));
  }
  if (t < PARTS[2][1]) {
    const k = inOut(seg(t, S.answer + 0.1, S.answer + 1.0));
    return clampCam(mix(clampCam({ ...c.held.asked, z: 1.75 }), on(c.made, 1.75), k));
  }
  if (t < PARTS[3][1]) return clampCam(mix(CAL, FULL, inOut(seg(t, 16.7, 18.0))));
  return clampCam(mix(clampCam({ ...c.held.blocked, z: 1.75 }), FULL, inOut(seg(t, S.undo + 0.3, S.undo + 1.3))));
}

function draw(c, t) {
  if (!c.spots) calibrate(c);
  state(c, t);
  const cam = camera(c, t);
  c.z = cam.z;
  c.win.style.transform = `translate(${fix(W / 2 - cam.fx * cam.z)}px, ${fix(H / 2 - cam.fy * cam.z)}px) scale(${fix(cam.z, 4)})`;

  /* the pointer comes up from below, presses, and goes */
  const shown = SHOWN.find(([a, b]) => t >= a && t < b);
  c.pointer.hidden = !shown;
  if (!shown) return;
  const legs = LEGS.filter(([, , a, b]) => a >= shown[0] && b <= shown[1]);
  let at = null;
  for (const [i, [from, to, a, b]] of legs.entries()) {
    if (i > 0 && t < a) break;
    const B = c.spots[to], A = from === 'in' ? { x: B.x + 160, y: B.y + 200 } : c.spots[from];
    const k = ease(seg(t, a, b));
    at = { x: lerp(A.x, B.x, k), y: lerp(A.y, B.y, k) };
  }
  c.pointer.style.opacity = fix(seg(t, shown[0], shown[0] + 0.2) * (1 - seg(t, shown[1] - 0.3, shown[1])));
  c.pointer.style.transform = `translate(${fix(at.x)}px, ${fix(at.y)}px)`;
}

/** One stretch of the story, starting `from` seconds in. */
export function AppStory({ from }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const host = useDom(build, draw, from + frame / fps);
  return <AbsoluteFill className="tb-video" ref={host} />;
}
