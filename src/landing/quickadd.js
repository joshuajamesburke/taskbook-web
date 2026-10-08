/* ---------------------------------------------------------------
   landing/quickadd.js — 01 Quick add, as the app actually behaves.

   A line is typed into the quick-add dialog. Its pills and chip bar
   change at exactly the characters where the real parser changes them
   (nlp.js parseQuickAdd, measured character by character), "Add task"
   clears the box back to its placeholder, and the task lands in
   Upcoming at the top of tomorrow's group — sorted by its 2 PM time,
   as views.js sorts that list.
   --------------------------------------------------------------- */
import { el, fmtDur } from '../util.js';
import { scene, seg, ease, fix } from './engine.js';
import { day, dayLabel, taskRow, secHead, addRow, composerBar, quickAddBox } from './kit.js';

const LINE = 'Draft brief tomorrow at 2pm p1 #Work @deep for 90m';

/** What the parser makes of the first n characters (offsets measured against the real parser). */
function parsed(n) {
  const at = LINE.indexOf('@');
  const s = { pills: [] };
  if (n >= 20) { s.date = n >= 27 ? 'Tomorrow 14:00' : 'Tomorrow'; s.pills.push(['d', n >= 27 ? 'Tomorrow, 2 PM' : 'Tomorrow']); }
  if (n >= 30) { s.priority = 'P1'; s.pills.push(['p', 'P1']); }
  s.project = n >= 33 ? 'Work' : 'Inbox';                     // a new task starts in the Inbox
  if (n >= 50) { s.estimate = '1h 30m'; s.pills.push(['', '1h 30m']); }
  if (n > at + 1) { s.labels = '@' + LINE.slice(at + 1, Math.min(n, at + 5)); s.pills.push(['l', s.labels]); }
  return s;
}

/* ------------------------------ build ------------------------------ */
const sec = document.getElementById('quick-add');
const stage = sec.querySelector('.lp-demo');
const qa = quickAddBox();

const TOMORROW = day(1);
const existing = [
  { title: 'Pull Q3 numbers from the warehouse', priority: 2, due: { date: TOMORROW }, duration: 90, labels: ['quick'], project: { name: 'Q3 Report', color: 'amber' } },
  { title: 'Take out the bins', priority: 4, due: { date: TOMORROW, recurring: 'every monday' }, duration: 5, project: { name: 'Home', color: 'mocha' } },
];
const draft = { title: 'Draft brief', priority: 1, due: { date: TOMORROW, time: '14:00' }, duration: 90, labels: ['deep'], project: { name: 'Work', color: 'indigo' } };
const minutes = (ts) => fmtDur(ts.reduce((n, t) => n + (t.duration || 30), 0));

const head = el('div');
const landing = el('div', { class: 'lp-land' }, taskRow(draft));
stage.append(el('div', { class: 'lp-zoom' },
  qa.box,
  el('div', { class: 'lp-window' },
    head,
    el('div', { class: 'sec-body' }, landing, ...existing.map(taskRow), addRow()))));

let rowH = 0;
let lastKey = '';
scene(sec, (p) => {
  // 0.04–0.45 type · 0.56–0.62 press Add task · 0.62 the box clears · 0.62–0.76 the task lands
  const added = p >= 0.62;
  const n = added ? 0 : Math.round(LINE.length * seg(p, 0.04, 0.45));
  qa.text.textContent = LINE.slice(0, n);
  qa.ph.hidden = n > 0;
  const s = parsed(n);
  const key = JSON.stringify(s);
  if (key !== lastKey) {
    lastKey = key;
    qa.pills.replaceChildren(...s.pills.map(([cls, text]) => el('span', { class: 'pill ' + cls }, text)));
    qa.bar.replaceChildren(...composerBar(s));
  }
  qa.add.classList.toggle('lp-pressed', p >= 0.56 && p < 0.62);

  if (!rowH) rowH = landing.firstChild.offsetHeight;
  const land = ease(seg(p, 0.62, 0.76));
  landing.style.height = fix(rowH * land, 1) + 'px';
  landing.style.opacity = fix(seg(p, 0.66, 0.76));
  const tasks = land > 0.5 ? [draft, ...existing] : existing;
  if (head.dataset.n !== String(tasks.length)) {
    head.dataset.n = tasks.length;
    head.replaceChildren(secHead(dayLabel(TOMORROW), tasks.length, minutes(tasks)));
  }
}, { dur: 4200 });
