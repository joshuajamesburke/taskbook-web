/* ---------------------------------------------------------------
   landing/assist.js — 07 Assist: picking a / command and running it,
   step for step as aipanel.js does it.

   "/" opens the actions menu and the arrow keys walk it; typing "br"
   narrows it to what matches; Tab locks /breakdown in as the lime chip,
   with what the command reads shown beside it; the context is typed
   after it; Enter sends. The thread then shows what was sent, a moment
   of "Working out the steps", and the change card with its Undo. The
   steps are a model's answer, so in the app they vary; the sentence
   and the card are exactly what the app writes for "into 4 steps".
   --------------------------------------------------------------- */
import { el, icon } from '../util.js';
import { scene, onResize, seg, fix } from './engine.js';
import { assistPanel, userMsg, botMsg, changeCard, drawnField } from './kit.js';

const sec = document.getElementById('assist');
const stage = sec.querySelector('.lp-demo');

// commands.js COMMANDS, in menu order
const COMMANDS = [
  ['/brief', 'Brief me on today', 'What’s due, what slipped, where to start'],
  ['/breakdown', 'Break down a task', 'Split into steps with estimates', 'a task name, and how fine to cut it'],
  ['/review', 'Review my plan', 'Spot overload and conflicts'],
  ['/timeblock', 'Time-block my day', 'Place tasks into free time'],
  ['/extract', 'Extract tasks', 'From notes, an email or a syllabus'],
  ['/week', 'Review the week', 'What landed, what slipped'],
];
const CONTEXT = 'Write onboarding copy into 4 steps';
const STEPS = ['Decide who the copy is for and the one thing it must say', 'Gather notes and examples from the current flow',
  'Draft the welcome, verify and profile screens', 'Edit it down, then read it aloud in the app'];

/* ------------------------------ build ------------------------------ */
const ai = assistPanel({ chips: ['Review plan', 'Break into phases', 'Time-block the project'] });
const { typed, ph } = drawnField(ai);
const slashBtn = ai.box.querySelector('.slash-btn'), hint = ai.box.querySelector('.ai-hint');
const compose = ai.panel.querySelector('.ai-compose');
const menu = el('div', { class: 'slash-menu', role: 'menu' });
compose.append(menu);

const empty = el('div', { class: 'ai-empty' }, el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
  el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'));
const sent = userMsg(`/breakdown ${CONTEXT}`);
const thinking = botMsg({ thinking: 'Working out the steps' });
const answer = botMsg({ hl: 'Added 4 steps', text: ' under “Write onboarding copy” — held to 4.',
  card: changeCard({ from: 'Write onboarding copy', to: '4 steps', count: '3h', items: STEPS }) });
const items = [...answer.querySelectorAll('.change-list li')];
ai.thread.append(empty, sent, thinking, answer);

const frame = el('div', { class: 'lp-window lp-appframe lp-solo' }, ai.panel);
stage.append(frame);

onResize(() => {
  const wide = innerWidth > 900;
  const h = wide ? innerHeight - 212 : 620;
  // tall enough for the menu to open upwards without leaving the panel, as wide as that allows
  const z = Math.max(0.7, Math.min(1.3, h / 640, (frame.parentNode.clientWidth - 2) / 440));
  ai.panel.style.zoom = z;
  frame.style.height = h + 'px';
  frame.style.width = 440 * z + 2 + 'px';
  ai.panel.style.height = h / z + 'px';
});

/* ------------------------------ the menu and the chip ------------------------------ */
let menuKey = '';
function drawMenu(q, on) {
  const key = `${q}|${on}`;
  if (key === menuKey) return;
  menuKey = key;
  const list = q ? COMMANDS.filter(([c]) => c.slice(1).startsWith(q)) : COMMANDS;
  menu.replaceChildren(
    el('div', { class: 'hd' }, el('span', {}, q ? `Actions matching /${q}` : 'Actions'),
      el('span', { class: 'tab-hint' }, el('span', { class: 'kbd' }, 'Tab'), 'to pick')),
    ...list.map(([c, title, desc], i) => el('button', { type: 'button', class: 'slash-item' + (i === on ? ' on' : '') },
      el('span', { class: 'cmd' }, c), el('span', { class: 'st' }, el('b', {}, title), el('span', {}, desc)))));
}
const ARG = COMMANDS[1][3];
const chip = el('span', { class: 'cmd-chip' }, el('span', { class: 'c' }, '/breakdown'), el('span', { class: 'l' }, 'Break down a task'),
  el('button', { type: 'button', class: 'chip-x' }, icon('x')));
ai.cmdRow.append(chip, el('span', { class: 'cmd-arg' }, ARG));

scene(sec, (p) => {
  // 0.03 "/" opens the menu · 0.1–0.36 arrows walk it · 0.4–0.43 "br" narrows it · 0.49 down to
  // /breakdown · 0.55 Tab: the chip · 0.56–0.68 the context · 0.7 Enter · 0.7–0.74 thinking · 0.74 answer
  const picked = p >= 0.55, sentNow = p >= 0.7;
  const menuOpen = p >= 0.03 && !picked;
  let text = '';
  if (!picked) text = p >= 0.43 ? '/br' : p >= 0.415 ? '/b' : p >= 0.03 ? '/' : '';
  else if (!sentNow) text = CONTEXT.slice(0, Math.round(CONTEXT.length * seg(p, 0.56, 0.68)));
  typed.textContent = text;

  const chipOn = picked && !sentNow;
  ai.cmdRow.hidden = !chipOn;
  ai.box.classList.toggle('has-cmd', chipOn);
  ai.box.classList.toggle('slash', menuOpen);
  slashBtn.classList.toggle('on', menuOpen);
  ph.textContent = text ? '' : chipOn ? `${ARG} — or press Enter to run` : 'Ask about your tasks, or tell me what to change…';
  hint.textContent = chipOn ? 'Enter runs it · Esc clears' : 'Type / for actions';

  menu.hidden = !menuOpen;
  if (menuOpen) {
    const narrowed = p >= 0.415;
    drawMenu(narrowed ? text.slice(1) : '', narrowed ? (p >= 0.49 ? 1 : 0) : Math.min(3, Math.floor(seg(p, 0.1, 0.36) * 4)));
  }

  empty.hidden = sentNow;
  sent.hidden = !sentNow;
  thinking.hidden = !sentNow || p >= 0.74;
  answer.hidden = p < 0.74;
  if (sentNow) ai.thread.scrollTop = ai.thread.scrollHeight;        // as draw() does: the newest answer in view
  // the three examples settle in one after another
  items.forEach((li, i) => {
    const t = seg(p, 0.75 + i * 0.03, 0.8 + i * 0.03);
    li.style.opacity = fix(t);
    li.style.transform = `translateY(${fix(6 * (1 - t))}px)`;
  });
}, { dur: 6000 });
