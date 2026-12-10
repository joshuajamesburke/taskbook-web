/* ---------------------------------------------------------------
   landing/hero.js — the hero: Assist doing the everyday work in a
   project's list, not only planning a week (that is week.js, further
   down the page).

   A course syllabus is dragged onto Assist; the panel shows where it
   will land, the file waits in the composer, and "Add the assignments
   to Biology" goes with it. Anything from a file waits for a yes
   (chat.js needsApproval), so the answer is a Proposed card; Apply
   makes the tasks and they arrive in the list with their dates. Then
   /breakdown is picked from the / menu and run on the biggest one, and
   its steps open beneath it. The reply sentences and the steps are a
   model's, so in the app they vary; the cards, their lines, the
   breakdown's sentence and every row are what the app shows for these
   tasks.

   It plays on a clock once it is in view, and again when it comes
   back. Below 900px it is Assist on its own, as on a phone. With
   reduced motion it is drawn finished.
   --------------------------------------------------------------- */
import { el, icon, fmtDate, fmtDur } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix } from './engine.js';
import { reduced } from '../ui/motion.js';
import {
  day, topbar, cursor, taskRow, pageHead, addRow, assistPanel, userMsg, botMsg, changeCard, actionCard,
  drawnField, drawSlashMenu, commandChip, fileChip, COMMANDS,
} from './kit.js';

const hero = document.querySelector('.lp-hero');
const frame = hero.querySelector('.lp-shot');

const PROJECT = 'Biology';
const FILE = 'BIO 201 syllabus.pdf';
const ASK = 'Add the assignments to Biology';
const CONTEXT = 'Research paper into 4 steps';
const HAD = [{ title: 'Email Dr. Lee about office hours', priority: 4 }];
// what Assist proposes from the syllabus: [title, priority, minutes, due in days]
const TASKS = [
  ['Problem set 4', 4, 60, 3],
  ['Lab report: enzyme kinetics', 2, 120, 6],
  ['Study for the midterm', 1, 180, 9],
  ['Research paper', 2, 360, 16],
];
const PAPER = TASKS.length - 1;
// the steps a model gave for "into 4 steps"; they take the parent's priority (commands.js runBreakdown)
const STEPS = [['Choose a topic and find five sources', 60], ['Outline the argument', 45], ['Write the first draft', 180],
  ['Revise and check the citations', 75]];

// seconds into the demo
const T = {
  grab: 0.3, over: 1.15, drop: 1.6, type0: 1.9, type1: 3.3, send: 3.6, answer: 5, apply: 6.6,
  slash: 7.6, b: 7.75, br: 7.9, bre: 8.05, tab: 8.45, ctx0: 8.6, ctx1: 9.9, run: 10.2, done: 11.2,
};
const DUR = 14;
const PH = 'Ask about your tasks, or tell me what to change…';

/* ------------------------------ build: the project's list ------------------------------ */
const head = el('div');
const had = HAD.map(taskRow);
const made = TASKS.map(([title, priority, duration, d]) => ({ title, priority, duration, due: { date: day(d) }, assist: true }));
const rows = made.map((t, i) => (i === PAPER ? el('div', { class: 'twrap' }) : taskRow(t)));
const paper = rows[PAPER];
const steps = STEPS.map(([title, duration]) => taskRow({ title, priority: made[PAPER].priority, duration, assist: true }));
const sub = el('div', { class: 'subwrap' }, ...steps, addRow('Add sub-task'));
const body = el('div', { class: 'sec-body' }, ...had, ...rows, addRow());
const page = el('div', { class: 'page lp-heropage' }, head, el('div', { class: 'sec' }, body));
const main = el('div', { class: 'lp-main' },
  topbar({ name: PROJECT, color: 'green', layout: 'list', assistOn: true }),
  el('div', { class: 'lp-heroscroll' }, page));

/* ------------------------------ build: Assist ------------------------------ */
const ai = assistPanel({ chips: ['Review plan', 'Break into phases', 'Time-block the project'] });
const field = drawnField(ai);
const send = ai.box.querySelector('.btn.accent-fill');
const slashBtn = ai.box.querySelector('.slash-btn'), hint = ai.box.querySelector('.ai-hint');
const menu = el('div', { class: 'slash-menu', role: 'menu', hidden: true });
ai.panel.querySelector('.ai-compose').append(menu);
ai.cmdRow.append(...commandChip('/breakdown'));
const ARG = COMMANDS.find(([c]) => c === '/breakdown')[3];
const waiting = fileChip(FILE);

// chat.js describe(), line for line
const line = ([title, p, min, d]) => ({
  verb: 'Add', text: title, meta: [fmtDate(day(d)), p < 4 ? `P${p}` : null, fmtDur(min), '#' + PROJECT].filter(Boolean).join(' · '),
});
const actions = TASKS.map(line);
const TEXT = `Here are the ${TASKS.length} assignments from the syllabus, each with its due date.`;

const empty = el('div', { class: 'ai-empty' }, el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
  el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'));
const sent1 = userMsg(ASK, [FILE]);
const think1 = botMsg({ thinking: 'Thinking' });
const proposed = botMsg({ text: TEXT, card: actionCard({ status: 'pending', actions }) });
const applied = botMsg({ text: TEXT, card: actionCard({ status: 'applied', actions, summary: `added ${TASKS.length}` }) });
const sent2 = userMsg(`/breakdown ${CONTEXT}`);
const think2 = botMsg({ thinking: 'Working out the steps' });
const broken = botMsg({
  hl: `Added ${STEPS.length} steps`, text: ` under “${TASKS[PAPER][0]}” — held to ${STEPS.length}.`,
  card: changeCard({ from: TASKS[PAPER][0], to: `${STEPS.length} steps`, count: fmtDur(STEPS.reduce((n, s) => n + s[1], 0)), items: STEPS.map((s) => s[0]) }),
});
ai.thread.append(empty, sent1, think1, proposed, applied, sent2, think2, broken);
const lines = (m) => [...m.querySelectorAll('.change-list li')];
const proposedLines = lines(proposed), brokenLines = lines(broken);
const apply = proposed.querySelector('.change-f .btn.accent-fill');

const pointer = cursor();
// what the browser shows under the pointer while a file is dragged: not the app's, so drawn plainly
const carried = el('div', { class: 'lp-dragfile' }, el('span', { class: 'chip' }, icon('file'), FILE));
const app = el('div', { class: 'lp-app lp-hasai lp-heroapp' }, main, ai.panel, carried, pointer);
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
    if (wide) { app.insertBefore(ai.panel, carried); frame.replaceChildren(app); }
    else { solo.replaceChildren(ai.panel, carried, pointer); frame.replaceChildren(solo); }
    if (wide) app.append(pointer);
  }
  if (wide) {
    z = frame.clientWidth / 1280;
    app.style.zoom = z;
  } else {
    z = frame.clientWidth / 440;
    solo.style.zoom = z;
    ai.panel.style.height = frame.clientHeight / z + 'px';
  }
  spots.clear();
  scrolled = '';
});

/** Where the pointer goes to press or drop on something: a little in from its left, just below its middle. */
function spot(name) {
  if (spots.has(name)) return spots.get(name);
  const node = { apply, send, box: ai.box }[name];
  const r = node?.getBoundingClientRect();
  if (!r?.width) return null;
  const root = (wide ? app : solo).getBoundingClientRect();
  const at = { x: (r.left - root.left) / z + Math.min(name === 'box' ? 150 : 30, r.width / z / 2), y: (r.top - root.top) / z + (r.height / z) * 0.6 };
  spots.set(name, at);
  return at;
}
/** Where the file is picked up: below the frame on the left, as if from the desktop. */
const origin = () => ({ x: wide ? 520 : 60, y: (wide ? 800 : (frame.clientHeight / z)) + 40 });

const appear = (node, t, at) => {
  const k = seg(t, at, at + 0.25);
  node.style.opacity = fix(k);
  node.style.transform = k < 1 ? `translateY(${fix(6 * (1 - k))}px)` : '';
};
const pressing = (node, t, at) => node?.classList.toggle('lp-press', t >= at - 0.15 && t < at);

/** How far the list has to slide up for the new steps to be in view. Measured afresh while it slides, where it
    rests rather than where it has slid to: fonts and the frame's size can still change under a first measurement. */
function shiftFor() {
  page.style.transform = '';
  const view = main.querySelector('.lp-heroscroll').getBoundingClientRect(), last = sub.getBoundingClientRect();
  return Math.max(0, (last.bottom - view.bottom) / z + 24);
}

let shownRows = '', menuQ = '';
scene(hero, (p) => {
  const t = p * DUR;
  // watched to the end (track.js counts it); drawn finished for reduced motion, which isn't watching
  if (p >= 1 && !reduced()) hero.dispatchEvent(new Event('lp-hero-done'));

  /* the list: the tasks arrive with Apply, the steps with the breakdown */
  const isMade = t >= T.apply, isBroken = t >= T.done;
  const key = `${isMade}|${isBroken}`;
  if (key !== shownRows) {
    shownRows = key;
    head.replaceChildren(pageHead(PROJECT, HAD.length + (isMade ? TASKS.length : 0)));
    paper.replaceChildren(taskRow({ ...made[PAPER], subs: isBroken ? { done: 0, total: STEPS.length, open: true } : null }),
      ...(isBroken ? [sub] : []));
  }
  rows.forEach((r, i) => { r.hidden = !isMade; if (isMade) appear(r, t, T.apply + 0.1 + i * 0.08); });
  steps.forEach((r, i) => appear(r, t, T.done + 0.25 + i * 0.08));
  if (wide) {
    const k = isBroken ? ease(seg(t, T.done + 0.2, T.done + 0.9)) : 0;
    page.style.transform = k ? `translateY(${fix(-shiftFor() * k)}px)` : '';
  }

  /* the thread */
  empty.hidden = t >= T.send;
  sent1.hidden = t < T.send;
  think1.hidden = t < T.send || t >= T.answer;
  proposed.hidden = t < T.answer || t >= T.apply;
  applied.hidden = t < T.apply;
  sent2.hidden = t < T.run;
  think2.hidden = t < T.run || t >= T.done;
  broken.hidden = t < T.done;
  appear(proposed, t, T.answer); appear(broken, t, T.done);
  proposedLines.forEach((li, i) => appear(li, t, T.answer + 0.15 + i * 0.07));
  brokenLines.forEach((li, i) => appear(li, t, T.done + 0.15 + i * 0.07));
  // as draw() does: the end while it thinks, an answer's question at the top once it lands
  const view = t >= T.done ? sent2 : t >= T.run ? 'end' : t >= T.answer ? sent1 : t >= T.send ? 'end' : null;
  const viewKey = view === 'end' ? `end${t >= T.run}` : view === sent1 ? 'one' : view === sent2 ? 'two' : 'top';
  if (viewKey !== scrolled) {
    scrolled = viewKey;
    ai.thread.scrollTop = view === 'end' ? ai.thread.scrollHeight : view ? view.offsetTop - 8 : 0;
  }

  /* the composer: the file held over it and dropped in, the request, then /breakdown picked from the menu */
  ai.panel.classList.toggle('dropping', t >= T.over && t < T.drop);
  ai.files.replaceChildren(...(t >= T.drop && t < T.send ? [waiting] : []));
  let text = '', chip = false, q = null;
  if (t >= T.type0 && t < T.send) text = ASK.slice(0, Math.round(ASK.length * seg(t, T.type0, T.type1)));
  else if (t >= T.slash && t < T.run) {
    if (t < T.tab) { text = t >= T.bre ? '/bre' : t >= T.br ? '/br' : t >= T.b ? '/b' : '/'; q = text.slice(1); }
    else { chip = true; text = CONTEXT.slice(0, Math.round(CONTEXT.length * seg(t, T.ctx0, T.ctx1))); }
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
  pressing(send, t, T.run);
  pressing(apply, t, T.apply);

  /* the pointer: carries the file in from below, drops it, then goes to Send and to Apply */
  const B = spot('box'), O = origin();
  let at = null;
  if (B && t < T.drop + 0.6) {
    const k = ease(seg(t, T.grab, T.drop));
    at = { x: lerp(O.x, B.x, k), y: lerp(O.y, B.y, k) };
  } else if (t < T.send + 0.4) at = spot('send') && { ...spot('send') };
  else if (t < T.apply + 0.5) {
    const S = spot('send'), A = spot('apply');
    if (S && A) { const k = ease(seg(t, T.answer + 0.4, T.apply - 0.2)); at = { x: lerp(S.x, A.x, k), y: lerp(S.y, A.y, k) }; }
  }
  // between the drop and Send it glides from the composer to the button
  if (t >= T.drop && t < T.send) {
    const S = spot('send');
    if (B && S) { const k = ease(seg(t, T.type1 - 0.4, T.send - 0.15)); at = { x: lerp(B.x, S.x, k), y: lerp(B.y, S.y, k) }; }
  }
  pointer.style.opacity = fix(seg(t, T.grab - 0.2, T.grab) * (1 - seg(t, T.apply + 0.2, T.apply + 0.5)));
  if (at) pointer.style.transform = `translate(${fix(at.x)}px, ${fix(at.y)}px)`;
  const holding = t >= T.grab && t < T.drop;
  carried.style.opacity = fix(holding ? seg(t, T.grab, T.grab + 0.15) : 0);
  if (at && holding) carried.style.transform = `translate(${fix(at.x + 14)}px, ${fix(at.y + 16)}px)`;
}, {
  clock: true, dur: DUR * 1000, cue: frame,
  // under way once most of it is on screen, so the drop onto the foot of the panel is seen
  ready: (r, V) => r.top < V * 0.5 && r.bottom > V * 0.4,
});
