/* ---------------------------------------------------------------
   Breakdown.jsx — /breakdown, in the project's list.

   After Undo, the week is back to its tasks, and the biggest one is
   still four hours with no first step. In the Friday presentation
   list, /breakdown is picked from the / menu (typed, Tab locks the
   chip), the task is named with "into 4 steps", and Enter runs it.
   The steps open under the task in the list, as the app does
   (commands.js runBreakdown: the parent's priority, the parent
   expanded), and the reply's change card says what was added.

   The thread is the same conversation as AppStory's, so what sits
   above the new turn is the timeblock card, now undone. The steps
   are a model's, so in the app they vary; the sentence, the card and
   every row are the app's. Laid out as landing/hero.js lays out its
   own /breakdown, and timed to the beat grid (timeline.mjs).
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { el, fmtDur, fmtDate, fmtTime, minToHhmm } from '../../src/util.js';
import {
  topbar, taskRow, pageHead, addRow, assistPanel, userMsg, botMsg, changeCard, actionCard, questionCard,
  drawnField, drawSlashMenu, commandChip, COMMANDS,
} from '../../src/landing/kit.js';
import { useDom } from './useDom.js';
import { seg, inOut, arrive, land, fix } from './motion.js';
import { B } from './timeline.mjs';
import {
  DAYS, DUMP, QUESTIONS, PICKS, PROJECT, TASKS, PLAN, line, trim, clampCam, mix, FULL, pulse,
} from './AppStory.jsx';

const SLIDES = TASKS[0];
const PRACTICE = TASKS[1];
const CONTEXT = `${SLIDES[0]} into 4 steps`;
// the steps a model gave for it; they take the parent's priority (P2 stays P2)
const STEPS = [['Outline the talk', 30], ['Draft the slides', 90], ['Make the charts', 60], ['Polish and time it', 60]];
const PH = 'Ask about your tasks, or tell me what to change…';
const ARG = COMMANDS.find(([c]) => c === '/breakdown')[3];

const row = ([title, p, min, d, time], subs) => taskRow({
  title, priority: p, duration: min, due: { date: DAYS[d], time }, assist: true, subs,
});

function build() {
  /* the list: the project's two tasks, the slides' steps waiting to open under it */
  const slidesWrap = el('div', { class: 'twrap' });
  const steps = STEPS.map(([title, duration]) => taskRow({ title, priority: SLIDES[1], duration, assist: true }));
  const sub = el('div', { class: 'subwrap' }, ...steps, addRow('Add sub-task'));
  const body = el('div', { class: 'sec-body' }, slidesWrap, row(PRACTICE), addRow());
  const page = el('div', { class: 'page lp-heropage' }, pageHead(PROJECT, 2), el('div', { class: 'sec' }, body));
  const main = el('div', { class: 'lp-main' },
    topbar({ name: PROJECT, color: 'blue', layout: 'list', assistOn: true }),
    el('div', { class: 'lp-heroscroll' }, page));

  /* Assist: the conversation so far, then the new turn */
  const ai = assistPanel({ chips: ['Review plan', 'Break into phases', 'Time-block the project'] });
  const field = drawnField(ai);
  const caret = ai.panel.querySelector('.lp-caret');
  const send = ai.box.querySelector('.btn.accent-fill');
  const slashBtn = ai.box.querySelector('.slash-btn'), hint = ai.box.querySelector('.ai-hint');
  const menu = el('div', { class: 'slash-menu', role: 'menu', hidden: true });
  ai.panel.querySelector('.ai-compose').append(menu);
  ai.cmdRow.append(...commandChip('/breakdown'));

  const undone = changeCard({
    from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(PLAN.reduce((n, b) => n + b[2] - b[1], 0)), undone: true,
    items: PLAN.map(([d, s, , title]) => `${trim(title, 34)} · ${fmtDate(DAYS[d], { weekday: false })} ${fmtTime(minToHhmm(s))}`),
  });
  const sent = userMsg(`/breakdown ${CONTEXT}`);
  const think = botMsg({ thinking: 'Working out the steps' });
  const broken = botMsg({
    hl: `Added ${STEPS.length} steps`, text: ` under “${SLIDES[0]}” — held to ${STEPS.length}.`,
    card: changeCard({ from: trim(SLIDES[0], 22), to: `${STEPS.length} steps`, count: fmtDur(STEPS.reduce((n, s) => n + s[1], 0)), items: STEPS.map((s) => s[0]) }),
  });
  ai.thread.append(
    userMsg(DUMP),
    botMsg({ text: 'Two quick questions, so this fits:', card: questionCard({ questions: QUESTIONS, answers: QUESTIONS.map((q, i) => q.options[PICKS[i]]) }) }),
    botMsg({
      text: 'Set up Friday’s presentation as a project, with the practice run on Thursday afternoon. The report and errands are in your Inbox.',
      card: actionCard({ status: 'applied', actions: [{ verb: 'Create project', text: PROJECT, meta: '' }, ...TASKS.map(line)], summary: 'added 5, created 1 project' }),
    }),
    userMsg('/timeblock'),
    botMsg({ hl: `Time-blocked ${new Set(PLAN.map((b) => b[3])).size} tasks`, text: ` across ${new Set(PLAN.map((b) => b[0])).size} days.`, card: undone }),
    sent, think, broken,
  );

  // no pointer: this one is all keyboard
  const app = el('div', { class: 'lp-app lp-hasai lp-heroapp' }, main, ai.panel);
  const ring = el('span', { class: 'tb-ring' });
  app.append(ring);
  const win = el('div', { class: 'tb-window lp-shot' }, app);
  const root = el('div', { style: { position: 'absolute', inset: '0' } }, win);
  return {
    root, win, app, ai, field, caret, send, slashBtn, hint, menu, slidesWrap, sub, steps, sent, think, broken, ring,
    brokenRows: [...broken.querySelectorAll('.change-list li')], z: 1, menuQ: '', opened: null,
  };
}

/* ------------------------------ draw: everything from `t` ------------------------------ */
const appear = (node, t, at, drop = 8) => {
  const k = seg(t, at, at + 0.3);
  node.style.opacity = fix(Math.min(1, k * 3));
  node.style.transform = k < 1 ? `translateY(${fix(-drop * (1 - land(k)))}px)` : '';
};

function state(c, t) {
  /* the list: the slides' row gains its count and opens with the steps */
  const open = t >= B.done;
  if (open !== c.opened) {
    c.opened = open;
    c.slidesWrap.replaceChildren(row(SLIDES, open ? { done: 0, total: STEPS.length, open: true } : null), ...(open ? [c.sub] : []));
  }
  // each step takes its room as it lands, so the list grows a step at a time rather than filling a gap
  c.steps.forEach((r, i) => { const at = B.done + 0.25 + i * 0.25; r.hidden = t < at; appear(r, t, at, 14); });

  /* the thread */
  c.sent.hidden = t < B.run;
  c.think.hidden = t < B.run || t >= B.done;
  c.broken.hidden = t < B.done;
  appear(c.sent, t, B.run, -8);
  appear(c.broken, t, B.done, -8);
  c.brokenRows.forEach((li, i) => { const at = B.done + 0.125 + i * 0.125; li.hidden = t < at; appear(li, t, at, -8); });
  c.think.querySelectorAll('.dots i').forEach((d, i) => {
    d.style.opacity = fix(0.25 + 0.75 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t - i * 0.15) / 1.2)));
  });
  c.ai.thread.scrollTop = t >= B.done ? c.sent.offsetTop - 8 : c.ai.thread.scrollHeight;

  /* the composer: /bre and the menu, Tab locks the chip, the task named, Enter */
  let text = '', chip = false, q = null;
  if (t >= B.slash && t < B.run) {
    if (t < B.tab) {
      const n = Math.min(3, Math.floor((t - B.slash) / 0.125));
      text = '/bre'.slice(0, 1 + n);
      q = text.slice(1);
    } else {
      chip = true;
      text = CONTEXT.slice(0, Math.round(CONTEXT.length * seg(t, B.ctx0, B.ctx1)));
    }
  }
  c.field.set(text, chip ? `${ARG} — or press Enter to run` : PH);
  c.ai.cmdRow.hidden = !chip;
  c.ai.box.classList.toggle('has-cmd', chip);
  c.ai.box.classList.toggle('slash', q !== null);
  c.slashBtn.classList.toggle('on', q !== null);
  c.hint.textContent = chip ? 'Enter runs it · Esc clears' : 'Type / for actions';
  c.menu.hidden = q === null;
  if (q !== null && q !== c.menuQ) { c.menuQ = q; drawSlashMenu(c.menu, q, 0); }
  const typing = (t >= B.slash && t < B.tab + 0.1) || (t >= B.ctx0 && t < B.ctx1 + 0.3);
  c.caret.style.opacity = typing ? 1 : ((t % 1.06) < 0.53 ? 1 : 0);
  c.send.classList.toggle('lp-pressed', t >= B.run - 0.14 && t < B.run + 0.02);
}

function rectIn(c, node) {
  const R = c.win.getBoundingClientRect(), r = node.getBoundingClientRect();
  return { x: (r.left - R.left) / c.z, y: (r.top - R.top) / c.z, w: r.width / c.z, h: r.height / c.z };
}
/** Where the camera holds, measured once in the state each shot is in, so no frame depends on another. */
function calibrate(c) {
  state(c, B.tab - 0.01);
  const box = rectIn(c, c.ai.box), menu = rectIn(c, c.menu);
  state(c, B.done + 2);
  const list = rectIn(c, c.slidesWrap), title = rectIn(c, c.root.querySelector('.page-head'));
  const send = (state(c, B.run - 0.01), rectIn(c, c.send));
  c.held = {
    // the menu and the composer under it
    compose: { fx: box.x + box.w / 2, fy: (menu.y + box.y + box.h) / 2, z: 2.0 },
    // the project's title down to the last step, from the left edge of the list
    list: { fx: list.x + 330, fy: (title.y + list.y + list.h) / 2, z: 1.75 },
    send: { x: send.x + send.w / 2, y: send.y + send.h / 2 },
  };
}

function camera(c, t) {
  const H = c.held;
  const compose = clampCam({ ...H.compose, z: H.compose.z * (1 + 0.05 * seg(t, 0, B.done)) });
  if (t < B.done) return compose;
  const list = clampCam(mix(compose, clampCam(H.list), arrive(seg(t, B.done + 0.02, B.done + 0.5))));
  return clampCam(mix(list, FULL, inOut(seg(t, B.wide, B.wide + 1.0))));
}

function draw(c, t) {
  if (!c.held) calibrate(c);
  state(c, t);
  const cam = camera(c, t);
  cam.z *= 1 + 0.08 * (1 - arrive(seg(t, 0, 0.45)));
  cam.z *= 1 + 0.035 * Math.max(pulse(t, B.tab), pulse(t, B.run), pulse(t, B.done));
  c.z = cam.z;
  c.win.style.transform = `translate(${fix(960 - cam.fx * cam.z)}px, ${fix(540 - cam.fy * cam.z)}px) scale(${fix(cam.z, 4)})`;

  const k = seg(t, B.run, B.run + 0.3), p = c.held.send;
  c.ring.hidden = k <= 0 || k >= 1;
  if (!c.ring.hidden) {
    const d = 14 + 46 * arrive(k);
    Object.assign(c.ring.style, {
      width: fix(d) + 'px', height: fix(d) + 'px', opacity: fix(0.85 * (1 - k)),
      transform: `translate(${fix(p.x - d / 2)}px, ${fix(p.y - d / 2)}px)`,
    });
  }
}

export function Breakdown() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const host = useDom(build, draw, frame / fps);
  return <AbsoluteFill className="tb-video" ref={host} />;
}
