/* ---------------------------------------------------------------
   landing/hero.js — the hero: what is on someone's plate, typed into
   Assist the way it comes out, becoming a planned week.

   Assist asks the two things it would otherwise guess (a tab each; a
   pick moves on, Continue sends), then makes the tasks: its card says
   what changed, the practice run lands on Thursday at the time it was
   given, and the two with only a date wait in the unscheduled strip.
   Auto time-block runs /timeblock and the week fills in. The questions
   and the replies are a model's, so in the app they vary; the cards,
   the strip, the sentence and every placement are the app's own: the
   blocks are schedule.js planSchedule run on this week, with these
   meetings as Google busy time and the default working hours.

   It plays on a clock once it is in view, and again when it comes
   back. Below 900px it is Assist on its own, as on a phone, where
   /timeblock is picked from the / menu instead. With reduced motion it
   is drawn finished.
   --------------------------------------------------------------- */
import { el, fmtDate, fmtTime, fmtDur, minToHhmm, addDays, startOfWeek, today } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix, settle } from './engine.js';
import { reduced } from '../ui/motion.js';
import {
  topbar, cursor, weekGrid, calToolbar, assistPanel, userMsg, botMsg, changeCard, actionCard, questionCard,
  drawnField, drawSlashMenu, commandChip, COMMANDS,
} from './kit.js';

const hero = document.querySelector('.lp-hero');
const frame = hero.querySelector('.lp-shot');

const MON0 = addDays(startOfWeek(today(), 1), 7);          // the visitor's next working week, so every day is ahead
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
// what Assist made: [title, priority, minutes, due day, time, project]
const TASKS = [
  ['Build the presentation slides', 2, 240, THU, null, PROJECT],
  ['Practice run', 4, 45, THU, '15:00', PROJECT],
  ['Finish the report', 2, 120, THU, null, null],
  ['Renew passport', 4, 30, null, null, null],
  ['Call mom', 4, 15, null, null, null],
];
const BUSY = [[0, hm(15), hm(16)], [1, hm(11), hm(12)], [2, hm(14), hm(15)], [3, hm(9), hm(10)], [4, hm(14), hm(15)]];
// planSchedule's output for this week, in the order it returns blocks: [day, start, end, title, priority, session]
// TODO(hero-plan): copied by hand, so a scheduler change can leave it stale. A unit test running planSchedule on this
// week and comparing would catch the drift. docs/known-gaps.md #8.
const PLAN = [
  [0, hm(9), hm(10, 20), 'Build the presentation slides', 2, ' (1/3)'],
  [0, hm(10, 30), hm(11, 50), 'Build the presentation slides', 2, ' (2/3)'],
  [0, hm(13, 15), hm(14, 35), 'Build the presentation slides', 2, ' (3/3)'],
  [1, hm(9), hm(10), 'Finish the report', 2, ' (1/2)'],
  [2, hm(9), hm(10), 'Finish the report', 2, ' (2/2)'],
  [0, hm(16, 10), hm(16, 40), 'Renew passport', 4, ''],
  [0, hm(12), hm(12, 15), 'Call mom', 4, ''],
];

// seconds into the demo; on a phone /timeblock is typed (N) where the wide one presses Auto time-block
const T = { type0: 0.5, type1: 3, send: 3.2, ask: 4, pick1: 5.2, pick2: 6, cont: 6.7, answer: 7.5, press: 8.9, run: 9, done: 9.8 };
const N = { slash: 8.2, t: 8.4, ti: 8.55, tab: 8.75 };
const DUR = 12.5;
const PH = 'Ask about your tasks, or tell me what to change…';

/* ------------------------------ build: the calendar ------------------------------ */
const wk = weekGrid({ days: DAYS, h0: 8, h1: 18 });
for (const [d, s, e] of BUSY) wk.layers[d].append(wk.busy(s, e));
// a task with a time but no blocks is drawn as an outline at that time (calendar.js, `ghost`)
const practice = wk.block(hm(15), hm(15, 45), 'Practice run', 4);
practice.classList.add('ghost');
wk.layers[THU].append(practice);
const placed = PLAN.map(([d, s, e, title, p, extra]) => { const b = wk.block(s, e, title, p, extra); wk.layers[d].append(b); return b; });
const loads = (on) => DAYS.map((d, i) => (on ? PLAN.filter((b) => b[0] === i).reduce((n, b) => n + b[2] - b[1], 0) : 0));

const dated = TASKS.filter(([, , , d, time]) => d != null && !time);
const strip = el('div', { class: 'unsched' },
  el('span', { class: 'unsched-note' }, `${dated.length} due in this range with no time set — drag one onto the grid, or let the assistant place them all.`),
  ...dated.map(([title, p, min]) => el('span', { class: `chip draggable p${p}` }, trim(title, 34), el('span', { class: 'muted' }, ' · ' + fmtDur(min)))));

const toolbar = calToolbar(DAYS);
const button = toolbar.querySelector('.btn.assist');
const main = el('div', { class: 'lp-main' },
  topbar({ name: 'Upcoming', glyph: 'calendarDays', layout: 'calendar', assistOn: true }),
  el('div', { class: 'cal page wide lp-calpage' }, toolbar, strip, wk.grid));

/* ------------------------------ build: Assist ------------------------------ */
const ai = assistPanel({ chips: ['Time-block my week', 'Review plan', 'What’s overloaded?'] });
const field = drawnField(ai);
const send = ai.box.querySelector('.btn.accent-fill');
const slashBtn = ai.box.querySelector('.slash-btn'), hint = ai.box.querySelector('.ai-hint');
const menu = el('div', { class: 'slash-menu', role: 'menu', hidden: true });
ai.panel.querySelector('.ai-compose').append(menu);
ai.cmdRow.append(...commandChip('/timeblock'));
const ARG = COMMANDS.find(([c]) => c === '/timeblock')[3];

// chat.js describe(), line for line
const line = ([title, p, min, d, time, project]) => ({
  verb: 'Add', text: title,
  meta: [d == null ? null : [fmtDate(DAYS[d]), time ? fmtTime(time) : null].filter(Boolean).join(', '),
    p < 4 ? `P${p}` : null, fmtDur(min), project ? '#' + project : null].filter(Boolean).join(' · '),
});

const empty = el('div', { class: 'ai-empty' }, el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
  el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'));
const sent = userMsg(DUMP);
const think1 = botMsg({ thinking: 'Thinking' });
let qCard = questionCard({ questions: QUESTIONS });
const asked = botMsg({ text: 'Two quick questions, so this fits:', card: qCard });
const think2 = botMsg({ thinking: 'Thinking' });
const made = botMsg({
  text: 'Set up Friday’s presentation as a project, with the practice run on Thursday afternoon. The report and errands are in your Inbox.',
  card: actionCard({ status: 'applied', actions: [{ verb: 'Create project', text: PROJECT, meta: '' }, ...TASKS.map(line)], summary: 'added 5, created 1 project' }),
});
const run = userMsg('/timeblock');
const think3 = botMsg({ thinking: 'Fitting the work in' });
const blocked = botMsg({
  hl: `Time-blocked ${new Set(PLAN.map((b) => b[3])).size} tasks`, text: ` across ${new Set(PLAN.map((b) => b[0])).size} days.`,
  card: changeCard({
    from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(PLAN.reduce((n, b) => n + b[2] - b[1], 0)),
    items: PLAN.map(([d, s, , title]) => `${trim(title, 34)} · ${fmtDate(DAYS[d], { weekday: false })} ${fmtTime(minToHhmm(s))}`),
  }),
});
ai.thread.append(empty, sent, think1, asked, think2, made, run, think3, blocked);
const rows = (m) => [...m.querySelectorAll('.change-list li')];
const madeRows = rows(made), blockedRows = rows(blocked);

const pointer = cursor();
const app = el('div', { class: 'lp-app lp-hasai lp-heroapp' }, main, ai.panel, pointer);
const solo = el('div', { class: 'lp-solo lp-herosolo' });

/* ------------------------------ fitting it to the frame ------------------------------
   Wide, it is the app's window at 1280×800, scaled as a whole; narrow, the panel alone. */
let wide = null, z = 1, scrolled = '';
const spots = new Map();
onResize(() => {
  const w = innerWidth > 900;
  if (w !== wide) {
    wide = w;
    frame.classList.toggle('lp-heroframe-solo', !wide);
    if (wide) { app.insertBefore(ai.panel, pointer); frame.replaceChildren(app); }
    else { solo.replaceChildren(ai.panel, pointer); frame.replaceChildren(solo); }
  }
  if (wide) {
    z = frame.clientWidth / 1280;
    app.style.zoom = z;
    wk.measure();
  } else {
    z = frame.clientWidth / 440;
    solo.style.zoom = z;
    ai.panel.style.height = frame.clientHeight / z + 'px';
  }
  spots.clear();
  scrolled = '';
});

/** Where the pointer goes to press something: a little in from its left, just below its middle. */
function spot(name) {
  if (spots.has(name)) return spots.get(name);
  const node = name === 'button' ? button
    : name === 'cont' ? qCard.querySelector('.ask-f .btn.accent-fill')
      : qCard.querySelectorAll('.ask-opt')[PICKS[name === 'opt1' ? 0 : 1]];
  if (!node?.isConnected || (name !== 'button' && qCard.classList.contains('done'))) return null;
  const root = (wide ? app : solo).getBoundingClientRect(), r = node.getBoundingClientRect();
  const at = { x: (r.left - root.left) / z + Math.min(70, r.width / z / 2), y: (r.top - root.top) / z + (r.height / z) * 0.6 };
  spots.set(name, at);
  return at;
}
// [from, to, leaving at, arriving at]: the pointer comes up from below, picks, picks, continues, and (wide) presses
const LEGS = [['start', 'opt1', 4.45, 5.05], ['opt1', 'opt2', 5.3, 5.85], ['opt2', 'cont', 6.1, 6.55], ['cont', 'button', 8.1, 8.75]];

const appear = (node, t, at) => {
  const k = seg(t, at, at + 0.25);
  node.style.opacity = fix(k);
  node.style.transform = k < 1 ? `translateY(${fix(6 * (1 - k))}px)` : '';
};
const pressing = (node, t, at) => node?.classList.toggle('lp-press', t >= at - 0.15 && t < at);

let shownCard = '', shownHeads = null, menuQ = '';
scene(hero, (p) => {
  const t = p * DUR;
  // watched to the end (track.js counts it); drawn finished for reduced motion, which isn't watching
  if (p >= 1 && !reduced()) hero.dispatchEvent(new Event('lp-hero-done'));

  /* the question card: asking, one picked and on to the next, both picked, then answered */
  const answered = t >= T.cont;
  const picks = [t >= T.pick1 ? PICKS[0] : undefined, t >= T.pick2 ? PICKS[1] : undefined];
  const cardKey = answered ? 'done' : picks.join();
  if (cardKey !== shownCard) {
    shownCard = cardKey;
    const next = answered
      ? questionCard({ questions: QUESTIONS, answers: QUESTIONS.map((q, i) => q.options[PICKS[i]]) })
      : questionCard({ questions: QUESTIONS, step: t >= T.pick1 ? 1 : 0, picks });
    qCard.replaceWith(next);
    qCard = next;
  }

  /* the thread */
  empty.hidden = t >= T.send;
  sent.hidden = t < T.send;
  think1.hidden = t < T.send || t >= T.ask;
  asked.hidden = t < T.ask;
  think2.hidden = t < T.cont || t >= T.answer;
  made.hidden = t < T.answer;
  run.hidden = t < T.run;
  think3.hidden = t < T.run || t >= T.done;
  blocked.hidden = t < T.done;
  appear(asked, t, T.ask); appear(made, t, T.answer); appear(blocked, t, T.done);
  madeRows.forEach((li, i) => appear(li, t, T.answer + 0.15 + i * 0.07));
  blockedRows.forEach((li, i) => appear(li, t, T.done + 0.15 + i * 0.07));
  // as draw() does: the end while it thinks, an answer's question at the top once it lands (a follow-up
  // has no question of its own, so the answer itself goes there)
  const view = t >= T.done ? run : t >= T.run ? 'end' : t >= T.answer ? made : t >= T.cont ? 'end' : sent;
  const viewKey = view === 'end' ? `end${t >= T.run}` : view === sent ? 'top' : view === made ? 'made' : 'run';
  if (viewKey !== scrolled) {
    scrolled = viewKey;
    ai.thread.scrollTop = view === 'end' ? ai.thread.scrollHeight : view === sent ? 0 : view.offsetTop - 8;
  }

  /* the composer: the dump as it comes out; on a phone, /timeblock picked from the menu */
  let text = '', chip = false, q = null;
  if (t < T.send) text = DUMP.slice(0, Math.round(DUMP.length * seg(t, T.type0, T.type1)));
  else if (!wide && t >= N.slash && t < T.run) {
    if (t < N.tab) { text = t >= N.ti ? '/ti' : t >= N.t ? '/t' : '/'; q = text.slice(1); }
    else chip = true;
  }
  field.set(text, chip ? `${ARG} — or press Enter to run` : PH);
  ai.cmdRow.hidden = !chip;
  ai.box.classList.toggle('has-cmd', chip);
  ai.box.classList.toggle('slash', q !== null);
  slashBtn.classList.toggle('on', q !== null);
  hint.textContent = chip ? 'Enter runs it · Esc clears' : 'Type / for actions';
  menu.hidden = q === null;
  if (q !== null && q !== menuQ) { menuQ = q; drawSlashMenu(menu, q, 0); }
  pressing(send, t, T.send);

  /* the calendar: the practice run and the strip arrive with the tasks, the blocks with /timeblock */
  if (wide) {
    const on = t >= T.done;
    if (on !== shownHeads) { shownHeads = on; wk.drawHeads(loads(on)); }
    strip.hidden = t < T.answer || on;
    practice.style.opacity = fix(seg(t, T.answer, T.answer + 0.3));
    placed.forEach((b, i) => {
      const k = seg(t, T.done + i * 0.06, T.done + i * 0.06 + 0.4);
      b.style.opacity = fix(Math.min(1, k * 2));
      b.style.transform = k < 1 ? `translateY(${fix(8 * (1 - settle(k)))}px)` : '';
    });
    pressing(button, t, T.press);
  }

  /* the pointer */
  const last = wide ? T.run + 0.1 : T.cont + 0.1;
  pointer.style.opacity = fix(seg(t, T.ask + 0.3, T.ask + 0.5) * (1 - seg(t, last, last + 0.3)));
  if (t >= T.ask && t < last + 0.4) {
    let at = null;
    for (const [i, [from, to, a, b]] of LEGS.entries()) {
      if ((t < a && i > 0) || (!wide && to === 'button')) continue;
      const B = spot(to), A = from === 'start' ? B && { x: B.x + 150, y: B.y + 190 } : spot(from) || B;
      if (A && B) { const k = ease(seg(t, a, b)); at = { x: lerp(A.x, B.x, k), y: lerp(A.y, B.y, k) }; }
    }
    if (at) pointer.style.transform = `translate(${fix(at.x)}px, ${fix(at.y)}px)`;
  }
  if (!answered) {
    pressing(qCard.querySelectorAll('.ask-opt')[t < T.pick1 ? PICKS[0] : PICKS[1]], t, t < T.pick1 ? T.pick1 : T.pick2);
    pressing(qCard.querySelector('.ask-f .btn.accent-fill'), t, T.cont);
  }
}, {
  clock: true, dur: DUR * 1000, cue: frame,
  // under way once most of it is on screen, so the typing at the foot of the panel is seen
  ready: (r, V) => r.top < V * 0.5 && r.bottom > V * 0.4,
});
