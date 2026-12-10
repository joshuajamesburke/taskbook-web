/* ---------------------------------------------------------------
   onboard.js — the guided start: a new account's first two minutes.

   An empty Inbox doesn't show what Taskbook does, and Assist is what
   sets it apart, so a new account is walked from nothing to a week
   Assist has planned, adapting to who it is:
   1. what it's for (school, work, a side project, life admin);
   2. when they get things done, with hours suggested from step 1,
      which the scheduler then plans inside;
   3. the connections that fit (Canvas for school, Gmail for work…);
   4. a brain dump, typed or spoken;
   5. Assist plans it, here rather than after setup closes: it reads
      the dump knowing steps 1 and 2, asks what it would otherwise
      guess, shows what it will make for a yes, then time-blocks it.
      The exchange is saved as an Assist conversation, which is open
      when setup closes, so the next change is one sentence away.
   Every step can be skipped, but leaving before Assist has planned
   anything asks once, saying what it would do (the one skip that costs
   them the point of Taskbook). What they said is kept as Assist memory
   (source 'asked'), shown as it is built, and saved before Assist
   plans, so the plan and every later prompt fit them.
   A connection that leaves for Google's consent screen comes back to
   the same step: progress is kept in sessionStorage until the end.
   Runs once per account (settings.onboarded, synced); Settings →
   General and taskbook.onboard() run it again. Finishing starts the
   Assist tour (tour.js), with its first step written into Assist.
   --------------------------------------------------------------- */
import { el, icon, DOW, DOW_FULL, fmtTime, fmtDate, fmtDur, hhmmToMin, logoMark, uid, sum } from '../util.js';
import {
  state, save, emit, addNote, removeNote, addTask, addProject, addLabel, getLabel, getProject, snapshot, newThread, addMessage,
} from '../store.js';
import { sync, isTrial } from '../sync.js';
import { visitCount } from '../visit.js';
import { count } from '../metrics.js';
import { enter, leave } from './motion.js';
import { toast } from './shell.js';
import { canvasMeta, connectCanvas, onCanvasChange } from '../canvas.js';
import { gcal, connectGcal, onGcalChange } from '../gcal.js';
import { gmailConnected, connectGmail, onGmailChange } from '../gmail.js';
import { todoist, connectTodoist, onTodoistChange } from '../todoist.js';
import { voiceSupported, listen } from './voice.js';
import { pickFiles, acceptDrops } from './files.js';
import { llmReady, askAssistant, applyActions, applyMemory, describe, turnText, planSchedule, applyPlan } from '../ai/engine.js';
import { parseQuickAdd, onADay } from '../nlp.js';
import { before } from './commands.js';
import { startTour, tourOn, nextStep, primeFor } from './tour.js';
import { saveBlock } from './save.js';

const KEY = 'taskbook.onboard';
const STEPS = 5;

const USES = [
  { id: 'school', icon: 'book', name: 'School', desc: 'Classes, assignments, exams', note: 'school (classes, assignments and exams)' },
  { id: 'work', icon: 'target', name: 'Work', desc: 'Projects, deadlines, meetings', note: 'work' },
  { id: 'side', icon: 'zap', name: 'A side project', desc: 'Something you’re building or making', note: 'a side project' },
  { id: 'life', icon: 'coffee', name: 'Life admin', desc: 'Errands, bills, home, health', note: 'life admin (errands, bills, home and health)' },
];

const D5 = [1, 2, 3, 4, 5], WE = [0, 6];
const PRESETS = {
  afterClass: { label: 'After class', sub: 'Weekdays, 3:30–9 PM', start: '15:30', end: '21:00', days: D5 },
  schoolDay: { label: 'In the school day', sub: 'Weekdays, 8 AM–3 PM', start: '08:00', end: '15:00', days: D5 },
  office: { label: 'Office hours', sub: 'Weekdays, 9 AM–5:30 PM', start: '09:00', end: '17:30', days: D5 },
  early: { label: 'Early starts', sub: 'Weekdays, 7 AM–3 PM', start: '07:00', end: '15:00', days: D5 },
  evenings: { label: 'Evenings', sub: 'Weekdays, 6–10 PM', start: '18:00', end: '22:00', days: D5 },
  weekends: { label: 'Weekends', sub: 'Saturday and Sunday, 10 AM–5 PM', start: '10:00', end: '17:00', days: WE },
};
const PRESETS_FOR = { school: ['afterClass', 'schoolDay'], work: ['office', 'early'], side: ['evenings', 'weekends'], life: ['evenings', 'weekends'] };

const SOURCES = {
  canvas: { name: 'Canvas', icon: 'book', desc: 'Your assignments and due dates, waiting in Incoming until you accept them.' },
  gcal: { name: 'Google Calendar', icon: 'calendar', desc: 'Plans around what’s already on your calendar, and puts your time blocks there.' },
  gmail: { name: 'Gmail', icon: 'mail', desc: 'Assist reads new email and offers the real to-dos in Incoming.' },
  todoist: { name: 'Todoist', icon: 'refresh', desc: 'Keeps the projects you pick in step with Todoist, both ways.' },
};
const SOURCES_FOR = { school: ['canvas', 'gcal', 'gmail'], work: ['gcal', 'gmail', 'todoist'], side: ['gcal', 'todoist'], life: ['gcal', 'todoist'] };

const DUMP_PH = {
  school: 'History essay draft due Friday\nStudy for the bio test next Tuesday, about 3 hours\nEmail Ms Rivera about the extension\nReturn the library books',
  work: 'Finish the Q3 report by Thursday\nPrep slides for Monday’s review, 2h\nReply to Dana about the contract\nBook flights for the offsite',
  side: 'Sketch the landing page\nWrite the first blog post this weekend\nSet up the domain\nAsk Sam for feedback on the logo',
  life: 'Pay the electric bill by the 15th\nCall the dentist to book a checkup\nGroceries on Saturday\nRenew my passport',
};

/* ------------------------------ progress ------------------------------ */
const fresh = () => ({ step: 1, far: 1, counted: false, uses: [], preset: null, start: null, end: null, days: null, dump: '', spoken: false, planned: false });
let p = fresh();
/* Assist's work on the dump. Not kept in sessionStorage: a reload asks again, unless the plan was already made
   (p.planned), when asking again would make every task twice. */
let ai = null;
const keep = () => { try { sessionStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: no resume, nothing else lost */ } };
const restore = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } };
const forget = () => { try { sessionStorage.removeItem(KEY); } catch { /* as above */ } };

/* Only a new account's first run is the funnel; Run it again would count people who have already been through it. */
const obCount = (name) => { if (!state.settings.onboarded) count(name); };

const presetsFor = (uses) => {
  const ids = [...new Set((uses.length ? ['school', 'work', 'side', 'life'].filter((u) => uses.includes(u)) : ['work', 'side']).flatMap((u) => PRESETS_FOR[u]))];
  return ids.slice(0, 4);
};
const sourcesFor = (uses) => [...new Set((uses.length ? ['school', 'work', 'side', 'life'].filter((u) => uses.includes(u)) : ['school', 'work']).flatMap((u) => SOURCES_FOR[u]))];

/* ------------------------------ the screen ------------------------------ */
let node = null, stepEl = null, footEl = null, hush = null, unwatch = [];

/** Opens the guided start for a new account once its copy has landed; a resumed one (back from Google) always. */
export function startOnboarding() {
  const wait = setInterval(() => {
    if (!sync.ready) return;
    clearInterval(wait);
    const resumed = restore();
    if (resumed) { p = { ...fresh(), ...resumed }; if (p.step === STEPS) startPlan(); open(); return; }
    if (!state.settings.onboarded && !state.tasks.length) open();
  }, 300);
}

/** Run it again (Settings → General, taskbook.onboard()). */
export function runOnboarding() { p = fresh(); ai = null; open(); }

function open() {
  if (node) return;
  if (!p.counted) { p.counted = true; keep(); obCount('ob_start'); }
  node = el('div', { class: 'ob', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Taskbook' });
  stepEl = el('div', { class: 'ob-step' });
  footEl = el('div', { class: 'ob-foot' });
  node.append(
    el('div', { class: 'ob-top' },
      el('span', { class: 'ob-brand' }, logoMark(24), el('span', {}, 'Taskbook')),
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn ghost sm', onClick: () => askSkip('setup') }, 'Skip setup')),
    el('div', { class: 'ob-card' }, stepEl, footEl));
  node.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); if (skipping) stay(false); else askSkip('setup'); } });
  document.body.append(node);
  document.body.classList.add('onboarding');
  enter(node);
  // a connection that finishes in the background (back from Google, a first Canvas read) updates its card
  const onConnect = () => { if (p.step === 3) draw(); };
  unwatch = [onCanvasChange(onConnect), onGcalChange(onConnect), onGmailChange(onConnect), onTodoistChange(onConnect)];
  draw();
}

function close() {
  hush?.(); hush = null;
  skipping = null;
  ai = null;                                            // an answer still on its way lands nowhere
  unwatch.forEach((f) => f()); unwatch = [];
  document.body.classList.remove('onboarding');
  if (node) leave(node, { ms: 220 });
  node = null;
}

function go(step) {
  p.step = Math.max(1, Math.min(STEPS, step));
  if (p.step > (p.far || 1)) {
    p.far = p.step;
    obCount(`ob_step_${p.step}`);
    if (p.step === 2) p.uses.forEach((u) => obCount(`ob_use_${u}`));
    if (p.step === STEPS && p.dump.trim()) obCount('ob_dump');
  }
  keep();
  if (p.step === STEPS) startPlan();
  draw();
  node?.querySelector('.ob-card')?.scrollTo?.({ top: 0 });
}

function draw() {
  if (!node) return;
  const body = skipping ? stepSkip() : [stepUses, stepHours, stepConnect, stepDump, stepPlan][p.step - 1]();
  // replaceChildren would write a null out as the word "null", so the optional pieces are filtered first
  stepEl.replaceChildren(...[el('div', { class: 'ob-count' }, `${p.step} of ${STEPS}`), ...body.content].filter(Boolean));
  footEl.replaceChildren(...[
    el('div', { class: 'ob-dots', 'aria-hidden': 'true' }, ...Array.from({ length: STEPS }, (_, i) => el('i', { class: i + 1 === p.step ? 'on' : i + 1 < p.step ? 'done' : '' }))),
    el('span', { class: 'spacer' }),
    p.step > 1 && p.step < STEPS && !skipping ? el('button', { class: 'btn ghost', onClick: () => go(p.step - 1) }, 'Back') : null,
    ...body.actions].filter(Boolean));
  setTimeout(() => (stepEl.querySelector('[data-autofocus]') || footEl.querySelector('.btn.primary, .btn.accent-fill'))?.focus({ preventScroll: true }), 40);
}

const head = (title, sub) => [el('h1', { class: 'ob-title' }, title), sub ? el('p', { class: 'ob-sub' }, sub) : null];
const memLine = (text) => el('div', { class: 'mem-line' }, icon('brain'), el('span', {}, text));
/* What Assist will know about them, shown as each answer is given, so memory is something they watch being made. */
const memPreview = (texts) => (texts.length ? el('div', { class: 'ob-mem' }, el('div', { class: 'ob-mem-h' }, 'Assist will remember'), ...texts.map(memLine)) : null);

/* 1 ------------------------------ what it's for ------------------------------ */
function stepUses() {
  const tiles = USES.map((u) => el('button', {
    class: 'ob-tile' + (p.uses.includes(u.id) ? ' on' : ''), type: 'button', 'aria-pressed': String(p.uses.includes(u.id)),
    onClick: () => { p.uses = p.uses.includes(u.id) ? p.uses.filter((x) => x !== u.id) : [...p.uses, u.id]; keep(); draw(); },
  }, el('span', { class: 'ob-ico' }, icon(u.icon)), el('span', { class: 'ob-tile-t' }, u.name), el('span', { class: 'ob-tile-d' }, u.desc),
    el('span', { class: 'ob-tick' }, icon('check'))));
  return {
    content: [...head('What will you use Taskbook for?', 'Pick any. Assist remembers it, so what it plans for you fits from the start.'),
      el('div', { class: 'ob-grid' }, ...tiles), memPreview(answerNotes().slice(0, p.uses.length ? 1 : 0))],
    actions: [el('button', { class: 'btn primary', onClick: () => go(2) }, p.uses.length ? 'Continue' : 'Skip this')],
  };
}

/* 2 ------------------------------ when ------------------------------ */
function hoursNow() {
  const s = state.settings;
  return { start: p.start || s.workStart, end: p.end || s.workEnd, days: p.days || s.workDays };
}
function pickPreset(id) {
  const x = PRESETS[id];
  Object.assign(p, { preset: id, start: x.start, end: x.end, days: [...x.days] });
  keep(); draw();
}
function stepHours() {
  const ids = presetsFor(p.uses);
  if (!p.preset) { const x = PRESETS[ids[0]]; Object.assign(p, { preset: ids[0], start: x.start, end: x.end, days: [...x.days] }); }
  const h = hoursNow();
  const time = (key) => el('input', {
    class: 'inp', type: 'time', value: h[key], 'aria-label': key === 'start' ? 'Start' : 'End',
    onChange: (e) => { p[key] = e.target.value || h[key]; p.preset = 'custom'; keep(); draw(); },
  });
  const days = el('div', { class: 'ob-days' }, ...DOW.map((d, i) => el('button', {
    class: 'btn sm' + (h.days.includes(i) ? ' primary' : ' ghost'), type: 'button', 'aria-pressed': String(h.days.includes(i)),
    onClick: () => { p.days = h.days.includes(i) ? h.days.filter((x) => x !== i) : [...h.days, i].sort(); p.preset = 'custom'; keep(); draw(); },
  }, d)));
  const len = Math.max(0, hhmmToMin(h.end) - hhmmToMin(h.start));
  return {
    content: [...head('When do you get things done?', 'Taskbook fits your work into these hours, and never plans past them.'),
      el('div', { class: 'ob-presets' }, ...ids.map((id, i) => el('button', {
        class: 'ob-preset' + (p.preset === id ? ' on' : ''), type: 'button', 'aria-pressed': String(p.preset === id),
        onClick: () => pickPreset(id),
      }, el('span', { class: 'ob-tile-t' }, PRESETS[id].label, i === 0 ? el('span', { class: 'ob-rec' }, 'Suggested') : null),
        el('span', { class: 'ob-tile-d' }, PRESETS[id].sub)))),
      el('div', { class: 'ob-custom' },
        el('div', { class: 'ob-times' }, time('start'), el('span', { class: 'muted' }, 'to'), time('end')),
        days),
      el('p', { class: 'ob-note' }, len && h.days.length
        ? `About ${Math.round((capacity(len) / 60) * 10) / 10} hours a day of planned work, leaving room for the interruptions that always come. Change it any time in Settings → Working hours.`
        : 'Pick at least one day, with an end after the start.'),
      len && h.days.length ? memPreview([hoursNote(h)]) : null],
    actions: [el('button', { class: 'btn primary', disabled: !len || !h.days.length, onClick: () => { applyHours(); go(3); } }, 'Continue')],
  };
}
// planned work is about three quarters of the window: a day that is fully booked never goes to plan
const capacity = (len) => Math.max(60, Math.min(480, Math.round((len * 0.75) / 15) * 15));
function applyHours() {
  const h = hoursNow(), s = state.settings;
  const len = hhmmToMin(h.end) - hhmmToMin(h.start);
  Object.assign(s, { workStart: h.start, workEnd: h.end, workDays: h.days, dailyCapMin: capacity(len), deepWorkCapMin: Math.min(240, capacity(len)) });
  save(); emit();
}

/* 3 ------------------------------ connections ------------------------------ */
function connected(id) {
  if (id === 'canvas') { const c = canvasMeta(); return c.feed || c.token; }
  if (id === 'gcal') return gcal.status !== 'off';
  if (id === 'gmail') return gmailConnected();
  if (id === 'todoist') return !!todoist.user;
  return false;
}
function stepConnect() {
  const cards = sourcesFor(p.uses).map((id) => sourceCard(id));
  return {
    content: [...head('Bring in what you already have', 'Connect what you use now, or skip and do it later in Settings. Nothing becomes a task without your say.'),
      el('div', { class: 'ob-sources' }, ...cards)],
    actions: [el('button', { class: 'btn primary', onClick: () => go(4) }, sourcesFor(p.uses).some(connected) ? 'Continue' : 'Skip for now')],
  };
}
function sourceCard(id) {
  const s = SOURCES[id];
  const done = connected(id);
  const card = el('div', { class: 'ob-source' + (done ? ' done' : '') },
    el('span', { class: 'ob-ico' }, icon(s.icon)),
    el('div', { class: 'ob-source-b' }, el('div', { class: 'ob-tile-t' }, s.name), el('div', { class: 'ob-tile-d' }, s.desc)));
  if (done) { card.append(el('span', { class: 'ob-ok' }, icon('check'), 'Connected')); return card; }

  const fail = (e) => toast(`${s.name}: ${e.message || e}`, { ms: 9000 });
  if (id === 'canvas' || id === 'todoist') {
    const field = el('input', {
      class: 'inp', spellcheck: 'false', autocomplete: 'off', type: id === 'todoist' ? 'password' : 'url',
      placeholder: id === 'canvas' ? 'Paste your Canvas calendar feed link' : 'Paste your Todoist API token',
    });
    const btn = el('button', {
      class: 'btn ghost', type: 'button', onClick: async () => {
        const v = field.value.trim();
        if (!v) { field.focus(); return; }
        btn.disabled = true;
        try {
          if (id === 'canvas') {
            const r = await connectCanvas({ feed: v });
            toast(r?.added ? `Canvas connected · ${r.added} assignment${r.added > 1 ? 's' : ''} waiting in Incoming` : 'Canvas connected');
          } else { await connectTodoist(v); toast('Todoist connected. Pick which projects to keep in step in Settings → Todoist.'); }
          draw();
        } catch (e) { fail(e); btn.disabled = false; }
      },
    }, 'Connect');
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
    card.append(el('div', { class: 'ob-source-f' }, field, btn,
      el('div', { class: 'ob-help' }, id === 'canvas'
        ? 'In Canvas, open Calendar, then Calendar Feed at the bottom right, and copy the link.'
        : 'In Todoist, open Settings → Integrations → Developer and copy the API token.')));
  } else {
    card.append(el('button', {
      class: 'btn ghost', type: 'button', onClick: async (e) => {
        e.currentTarget.disabled = true;
        keep();                                            // Google's screen leaves the page; this step is where it comes back
        try { await (id === 'gcal' ? connectGcal({ prompt: 'consent' }) : connectGmail()); draw(); }
        catch (err) { fail(err); draw(); }
      },
    }, 'Connect'));
  }
  return card;
}

/* 4 ------------------------------ the brain dump ------------------------------ */
function stepDump() {
  const first = ['school', 'work', 'side', 'life'].find((u) => p.uses.includes(u));
  // sending the dump to Assist is an AI moment, so it takes the lime fill, like Send
  const label = () => (p.planned ? 'Continue' : p.dump.trim() ? 'Plan it with Assist' : 'Skip this');
  const look = () => 'btn ' + (p.dump.trim() && !p.planned ? 'accent-fill' : 'primary');
  const cont = el('button', { class: look(), onClick: () => { hush?.(); if (p.dump.trim() || p.planned) go(5); else askSkip('dump'); } }, label());
  const relabel = () => { cont.textContent = label(); cont.className = look(); };
  const area = el('textarea', {
    class: 'inp ob-dump', rows: 7, value: p.dump, 'data-autofocus': '', 'aria-label': 'Everything on your plate',
    placeholder: DUMP_PH[first] || 'Finish the report by Thursday\nCall the dentist\nGroceries on Saturday\nPlan the trip in June',
    onInput: (e) => { p.dump = e.target.value; keep(); relabel(); },
  });
  const tools = [];
  if (voiceSupported()) {
    const mic = el('button', {
      class: 'btn ghost sm', type: 'button', onClick: () => {
        if (hush) { hush(); return; }
        const base = area.value ? area.value.replace(/\s*$/, '\n') : '';
        mic.classList.add('on'); mic.replaceChildren(icon('stop'), 'Stop');
        const l = listen({
          onText: (fin, interim) => { area.value = base + fin + (interim ? ' ' + interim : ''); },
          onEnd: (text, err) => {
            hush = null;
            if (err) toast(err, { ms: 8000 });
            area.value = base + (text || ''); p.dump = area.value;
            if (text) p.spoken = true;                       // Assist is told to expect a transcript
            keep(); relabel();
            mic.classList.remove('on'); mic.replaceChildren(icon('mic'), 'Say it instead');
          },
        });
        hush = () => l.stop();
      },
    }, icon('mic'), 'Say it instead');
    tools.push(mic);
  }
  return {
    content: [...head('What’s on your plate?', 'Get it all out of your head: due dates, errands, half-ideas. One per line, or just ramble. Assist turns it into tasks, asks about anything it would otherwise guess, and plans it into your week.'),
      area, tools.length ? el('div', { class: 'ob-tools' }, ...tools) : null],
    actions: [cont],
  };
}

/* 5 ------------------------------ Assist plans it ------------------------------ */
const planPrompt = (dump) => `I just set up Taskbook, and this is everything on my plate right now:\n\n${dump}\n\n`
  + 'Turn it into tasks, grouped into projects where several belong together, with the dates and times I mentioned. '
  + 'Give each task an estimate in minutes, so it can be planned into my week.';

/** Going to step 5 sends the dump, unless Assist has already read this exact text or the plan is made. */
function startPlan() {
  const dump = p.dump.trim();
  if (!dump || p.planned) { ai = null; return; }
  if (ai && ai.dump === dump) return;                   // back from step 4 with the list unchanged: its answer still stands
  plan(dump);
}

async function plan(dump) {
  remember();                                           // steps 1 and 2 ride at the top of this prompt, as of every later one
  const run = ai = { phase: 'thinking', dump, prompt: planPrompt(dump), memory: [] };
  if (!llmReady()) { byLine(run); return; }
  try {
    const res = await askAssistant([], run.prompt, [], { voice: p.spoken });
    if (ai !== run) return;
    learnFrom(run, res);
    if (res.questions.length) {
      Object.assign(run, { phase: 'asking', reply: res.reply, questions: res.questions, picks: res.questions.map(() => ({ chosen: [], other: '', files: [] })) });
    } else propose(run, res);
  } catch (e) {
    if (ai !== run) return;
    byLine(run, e.message || String(e));
  }
  if (p.step === STEPS) draw();
}

/* The answers go back the way the panel sends them, as a turn that may not ask again. */
async function answerQuestions(gave) {
  const run = ai;
  if (!run || run.phase !== 'asking') return;
  const answers = run.questions.map((q, i) => [...run.picks[i].chosen.map((j) => q.options[j].label), run.picks[i].other.trim(),
    ...run.picks[i].files.map((f) => `${f.name} (attached)`)].filter(Boolean).join(', ') || null);
  gave = gave && answers.some(Boolean);
  // a document given as an answer goes with it; whatever comes back is listed for a yes, as everything here is
  const sent = gave ? run.picks.flatMap((pk) => pk.files) : [];
  if (sent.length) count('q_file');
  run.asked = { role: 'assistant', text: run.reply, questions: run.questions, status: gave ? 'answered' : 'skipped', ...(gave ? { answers } : {}) };
  Object.assign(run, { phase: 'thinking', thinking: gave ? 'Planning it with your answers' : 'Going with its best guess' });
  draw();
  try {
    const res = await askAssistant([{ role: 'user', text: run.prompt }, { role: 'assistant', text: turnText(run.asked) }],
      gave ? 'Those are my answers. Go ahead.' : 'Skip the questions and go ahead.', sent, { noQuestions: true });
    if (ai !== run) return;
    learnFrom(run, res);
    propose(run, res);
  } catch (e) {
    if (ai !== run) return;
    byLine(run, e.message || String(e));
  }
  if (p.step === STEPS) draw();
}

function learnFrom(run, res) {
  const kept = applyMemory(res.memory);
  run.memory.push(...kept.added);
}

function propose(run, res) {
  run.reply = res.reply;
  if (!res.actions.length) { byLine(run, null); return; }
  // a deletion is shown but never ticked for them: setup is no place to lose a task by not reading closely
  Object.assign(run, { phase: 'review', actions: res.actions, keep: res.actions.map((a) => a.type !== 'delete') });
}

/* No model to read it (no account to bill, the day's allowance spent, a failed call): each line becomes a task the way
   quick add reads it, recurrence and all, and the scheduler still plans them, so setup ends in a week either way. */
function byLine(run, why = null) {
  obCount('ob_local');
  const actions = [];
  for (const line of run.dump.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const q = parseQuickAdd(line);
    if (!q.content.trim()) continue;
    q.due = onADay(q.due);
    actions.push({
      type: 'add', content: q.content, project: q._newProject || (q.projectId ? getProject(q.projectId)?.name : undefined),
      due: q.due?.date, time: q.due?.time, duration: q.duration || undefined, priority: q.priority, labels: q.labels, q,
    });
  }
  Object.assign(run, { phase: 'review', actions, keep: actions.map(() => true), local: true, why });
}

/* A "project" action that tasks name is made with them, so it isn't a row of its own, and it isn't made when every
   one of its tasks is unticked. */
const namesProject = (run, name) => run.actions.some((a) => a.type === 'add' && a.project?.toLowerCase() === name.toLowerCase());
function chosen(run) {
  const kept = run.actions.filter((_, i) => run.keep[i]);
  const used = new Set(kept.filter((a) => a.type === 'add' && a.project).map((a) => a.project.toLowerCase()));
  return run.actions.filter((a, i) => (a.type === 'project' && namesProject(run, a.name) ? used.has(a.name.toLowerCase()) : run.keep[i]));
}

/** Makes what they ticked, fits it into their hours, and keeps the exchange as an Assist conversation. */
function addAndPlan() {
  const run = ai;
  if (!run || run.phase !== 'review') return;
  const picked = chosen(run);
  if (!picked.some((a) => a.type !== 'project')) return;
  const had = new Set(state.tasks.map((t) => t.id));
  const touched = before(picked.filter((a) => a.id).map((a) => a.id));
  const res = applyActions(picked.filter((a) => !a.q));
  const local = picked.filter((a) => a.q);
  if (local.length) {
    snapshot('add tasks');
    const made = {};
    for (const { q } of local) {
      const pid = q._newProject ? (made[q._newProject.toLowerCase()] ||= addProject({ name: q._newProject }).id) : q.projectId;
      q.labels.forEach((l) => { if (!getLabel(l)) addLabel(l); });
      addTask({ content: q.content, projectId: pid, priority: q.priority, labels: q.labels, due: q.due, duration: q.duration, deadline: q.deadline }, { silent: true });
    }
    res.added += local.length;
    res.projects.push(...Object.values(made));
  }
  const made = state.tasks.filter((t) => !had.has(t.id));

  // a task with a time of its own is an appointment already; the rest are fitted round it
  const open = made.filter((t) => !t.completed && !t.due?.time);
  const was = before(open.map((t) => t.id));
  const week = open.length ? planSchedule(open, { days: 14 }) : null;
  if (week?.blocks.length) {
    applyPlan(week);
    state.ui.calAnchor = Object.keys(week.byDay).sort()[0];   // Upcoming's calendar opens where the blocks start
  }

  newThread();
  addMessage({ id: uid('m'), role: 'user', text: run.dump, ...(p.spoken ? { voice: true } : {}) });
  if (run.asked) addMessage({ id: uid('m'), ...run.asked });
  const shown = picked.map(({ q, ...a }) => a);          // a quick-add parse is no use to the thread, and would bloat the sync
  addMessage({
    id: uid('m'), role: 'assistant', text: run.reply || 'Each line went in as a task.',
    ...(run.memory.length ? { memory: { added: run.memory.map((n) => ({ id: n.id, text: n.text, source: n.source })), forgot: [] } } : {}),
    actions: shown, keep: shown.map(() => true), status: 'applied', result: res,
    undo: { created: made.map((t) => t.id), before: touched, projects: res.projects },
  });
  if (week?.blocks.length) {
    const ids = [...new Set(week.blocks.map((b) => b.taskId))];
    const days = Object.keys(week.byDay).length;
    addMessage({
      id: uid('m'), role: 'assistant',
      text: `{{hl}}Time-blocked ${ids.length} task${ids.length === 1 ? '' : 's'}{{/hl}} across ${days} day${days === 1 ? '' : 's'}, inside the hours you set.`,
      change: {
        from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(sum(week.blocks.map((b) => b.minutes))),
        items: week.blocks.slice(0, 12).map((b) => `${trim(b.task.content, 34)} · ${fmtDate(b.day, { weekday: false })} ${fmtTime(b.start.slice(11))}`),
        ids, edit: 'blocks', undo: { created: [], before: was.filter((x) => ids.includes(x.id)) },
      },
    });
  }
  save(); emit();
  Object.assign(run, { phase: 'planned', week, made, result: res });
  p.planned = true;
  obCount('ob_planned');
  if (isTrial()) visitCount('trial_planned');
  count('add_ai', res.added);
  keep();
  draw();
  node?.querySelector('.ob-card')?.scrollTo?.({ top: 0 });
}
const trim = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function stepPlan() {
  if (!ai) return stepDone();
  return { thinking: thinkingView, asking: askingView, review: reviewView, planned: plannedView }[ai.phase](ai);
}

function thinkingView(run) {
  return {
    content: [...head(run.thinking || 'Assist is reading your list', null),
      el('div', { class: 'thinking', role: 'status' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')),
        run.asked ? 'Making the tasks, then fitting them into your week' : 'Working out what’s a task, what belongs together, and what it would have to guess'),
      el('div', { class: 'ob-quote' }, run.dump)],
    actions: [el('button', { class: 'btn ghost', onClick: () => { ai = null; go(4); } }, 'Back')],
  };
}

function askingView(run) {
  const qs = run.questions.map((q, i) => {
    const pk = run.picks[i];
    const opts = q.options.map((o, j) => {
      const b = el('button', {
        type: 'button', class: 'ask-opt' + (pk.chosen.includes(j) ? ' on' : ''), role: q.multi ? 'checkbox' : 'radio', 'aria-checked': String(pk.chosen.includes(j)),
        onClick: () => {
          pk.chosen = q.multi ? (pk.chosen.includes(j) ? pk.chosen.filter((x) => x !== j) : [...pk.chosen, j]) : (pk.chosen.includes(j) ? [] : [j]);
          if (!q.multi) { pk.other = ''; other.value = ''; }
          mark();
        },
      }, el('span', { class: 'ask-mark' }, pk.chosen.includes(j) ? icon('check') : null),
      el('span', { class: 'ask-ol' }, el('b', {}, o.label), o.description ? el('span', {}, o.description) : null));
      return b;
    });
    // picks are marked in place: a redraw would take the focus, and the text typed into "Something else"
    const mark = () => opts.forEach((b, j) => {
      const on = pk.chosen.includes(j);
      b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
      b.firstChild.replaceChildren(...(on ? [icon('check')] : []));
    });
    const long = !!q.input;                  // an explanation, or a document described instead of attached
    const other = el(long ? 'textarea' : 'input', {
      class: 'inp ask-other' + (long ? ' long' : ''), value: pk.other, rows: long ? 3 : null, 'aria-label': `${q.question} Your own answer`,
      placeholder: q.input === 'file' ? 'Or paste it, or describe it…' : q.input === 'text' ? 'In your own words…' : q.options.length ? 'Something else…' : 'Your answer',
      onInput: (e) => { pk.other = e.target.value; if (!q.multi && pk.other.trim()) { pk.chosen = []; mark(); } },
      onKeydown: (e) => { if (e.key === 'Enter' && !(long && e.shiftKey)) { e.preventDefault(); answerQuestions(true); } },
    });
    const take = (got) => { pk.files.push(...got); draw(); };
    const attach = q.input === 'file' ? el('div', { class: 'ask-files' },
      ...pk.files.map((f, j) => el('span', { class: 'chip' }, icon('file'), f.name,
        el('button', { class: 'chip-x', type: 'button', 'aria-label': `Remove ${f.name}`, onClick: () => { pk.files.splice(j, 1); draw(); } }, icon('x')))),
      el('button', { class: 'btn sm ghost', type: 'button', onClick: () => pickFiles(take) }, icon('paperclip'), pk.files.length ? 'Attach another' : 'Attach a file'),
      el('span', { class: 'muted small' }, 'or drop it here')) : null;
    const node = el('div', { class: 'ask-q' + (attach ? ' wants-file' : '') },
      el('div', { class: 'ask-qh' }, q.header ? el('span', { class: 'ask-tag' }, q.header) : null, el('span', { class: 'grow' }, q.question),
        q.multi ? el('span', { class: 'ask-hint' }, 'Pick any') : null),
      el('div', { class: 'ask-opts', role: q.multi ? 'group' : 'radiogroup', 'aria-label': q.question }, ...opts, attach, other));
    if (attach) acceptDrops(node, { onFiles: take });
    return node;
  });
  return {
    content: [...head(run.questions.length > 1 ? 'A few questions first' : 'One question first',
      run.reply || 'So the plan fits, rather than guessing. Skip any you like.'),
    el('div', { class: 'ask' }, ...qs)],
    actions: [
      el('button', { class: 'btn ghost', onClick: () => answerQuestions(false) }, 'Skip, use your best guess'),
      el('button', { class: 'btn accent-fill', onClick: () => answerQuestions(true) }, 'Continue')],
  };
}

function reviewView(run) {
  const rows = run.actions.map((a, i) => ({ a, i })).filter(({ a }) => !(a.type === 'project' && namesProject(run, a.name)));
  const exists = (name) => state.projects.some((x) => !x.archived && x.name.toLowerCase() === name.toLowerCase());
  const groups = new Map();
  for (const r of rows) {
    const key = r.a.type === 'add' ? (r.a.project || 'Inbox') : r.a.type === 'project' ? 'New projects' : 'Changes to your tasks';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const go5 = el('button', { class: 'btn accent-fill', onClick: addAndPlan });
  const count = () => {
    const n = chosen(run).filter((a) => a.type !== 'project').length;
    go5.disabled = !n;
    go5.textContent = n ? `Add ${n} and plan my week` : 'Nothing ticked';
  };
  count();
  const cards = [...groups].map(([name, list]) => el('div', { class: 'change' },
    el('div', { class: 'change-h' },
      el('span', { class: 'from' }, list[0].a.type === 'add' ? '#' + name : name),
      list[0].a.type === 'add' && name !== 'Inbox' && !exists(name) ? el('span', { class: 'to' }, 'new project') : null,
      el('span', { class: 'n' }, `${list.length}`)),
    el('ul', { class: 'change-list' }, ...list.map(({ a, i }) => {
      const d = describe(a);
      const meta = a.type === 'add'
        ? [a.due ? fmtDate(a.due) : null, a.time ? fmtTime(a.time) : null, a.duration ? fmtDur(a.duration) : null, a.priority < 4 ? `P${a.priority}` : null].filter(Boolean).join(' · ')
        : d.meta;
      const li = el('li', { class: run.keep[i] ? '' : 'off' }, el('label', { class: 'ob-pick' },
        el('input', {
          class: 'cbx', type: 'checkbox', checked: run.keep[i], 'aria-label': `Include: ${d.text}`,
          onChange: (e) => { run.keep[i] = e.target.checked; li.classList.toggle('off', !e.target.checked); count(); },
        }),
        el('span', { class: 'ob-pick-t' }, a.type === 'add' ? null : el('b', {}, d.verb + ' '), d.text),
        meta ? el('span', { class: 'ob-pick-m' }, meta) : null));
      return li;
    }))));
  const said = run.local
    ? (run.why ? `Assist couldn’t answer just now (${run.why}), so each line is one task, as written.` : !llmReady() ? 'Assist needs an account or your own key to read it, so each line is one task, as written.' : 'Assist didn’t find tasks in that, so each line is one, as written.')
    : null;
  return {
    content: [...head('Here’s what Assist made of it', said || run.reply || 'Untick anything you don’t want.'),
      said && run.reply ? el('p', { class: 'ob-note' }, `Assist said: “${run.reply}”`) : null,
      ...cards,
      run.memory.length ? memPreview(run.memory.map((n) => n.text)) : null,
      el('p', { class: 'ob-note' }, 'Nothing is added until you say so. Then the tasks are fitted into the hours you set, around anything already on your calendar.')],
    actions: [el('button', { class: 'btn ghost', onClick: () => go(4) }, 'Back'), go5],
  };
}

function plannedView(run) {
  const { week, made, result } = run;
  const blocks = week?.blocks || [];
  const byDay = {};
  for (const b of blocks) {
    (byDay[b.day] ||= []).push({ at: b.start.slice(11), title: b.task.content, len: b.minutes, part: b.sessions > 1 ? `part ${b.session} of ${b.sessions}` : '' });
  }
  for (const t of made.filter((x) => x.due?.time)) (byDay[t.due.date] ||= []).push({ at: t.due.time, title: t.content, len: t.duration, part: 'set time' });
  Object.values(byDay).forEach((xs) => xs.sort((a, b) => a.at.localeCompare(b.at)));
  const days = Object.keys(byDay).sort();
  const total = sum(blocks.map((b) => b.minutes));
  const SHOW = 4, PER_DAY = 4;
  const n = made.length, k = result.projects.length;
  const sub = [
    `Assist made ${n} task${n === 1 ? '' : 's'}${k ? ` in ${k} new project${k === 1 ? '' : 's'}` : ''}`,
    total ? ` and fitted ${fmtDur(total)} of work into the hours you set.` : '.',
    week?.unplaced.length ? ` ${week.unplaced.length} didn’t fit: ${week.unplaced[0].reason}` : '',
  ].join('');
  const notes = [...new Set([...answerNotes(), ...run.memory.map((x) => x.text)])];
  return {
    content: [...head(days.length ? 'Your week, planned' : 'Your tasks are in', sub),
      days.length ? el('div', { class: 'ob-week' },
        ...days.slice(0, SHOW).map((d) => el('div', { class: 'ob-day' },
          el('div', { class: 'ob-day-h' }, fmtDate(d)),
          el('div', { class: 'ob-slots' },
            ...byDay[d].slice(0, PER_DAY).map((x) => el('div', { class: 'ob-slot' },
              el('span', { class: 'ob-slot-t' }, fmtTime(x.at)),
              el('span', { class: 'ob-slot-n' }, x.title),
              el('span', { class: 'ob-slot-d' }, [x.len ? fmtDur(x.len) : null, x.part].filter(Boolean).join(' · ')))),
            byDay[d].length > PER_DAY ? el('div', { class: 'ob-slot more' }, `+ ${byDay[d].length - PER_DAY} more`) : null))),
        days.length > SHOW ? el('div', { class: 'ob-day more' }, `+ ${days.length - SHOW} more day${days.length - SHOW === 1 ? '' : 's'}, all in Upcoming`) : null) : null,
      memPreview(notes),
      el('p', { class: 'ob-note' }, 'Assist stays open when you go in, with a short tour of what else it does, starting with changing this plan in your own words.'),
      trialSave(run)],
    actions: [el('button', { class: 'btn primary', onClick: () => finish() }, 'Open Taskbook')],
  };
}

/* A trial is asked to save here, under the week it has just seen planned: the most it will ever have to lose. Once,
   in the flow, and Open Taskbook goes on without it. */
function trialSave(run) {
  if (!isTrial()) return null;
  if (!run.saveShown) { run.saveShown = true; visitCount('save_shown'); }
  return el('div', { class: 'ob-save' },
    el('div', { class: 'ob-save-h' }, 'Keep this week'),
    el('p', { class: 'ob-note' }, 'You’re trying Taskbook without an account, so this plan is only in this browser. Save it to an account to keep it and open it on your other devices.'),
    saveBlock({ onSaved: () => finish() }));
}

/* No brain dump (or setup resumed after the plan was made): a few next steps, chosen from their answers. */
function tips() {
  const out = [];
  const has = (u) => p.uses.includes(u);
  if (p.planned) out.push(['assist', 'Your tasks and time blocks are in. Open Assist to change anything in your own words.']);
  if (state.incoming.items.length) out.push(['incoming', `${state.incoming.items.length} item${state.incoming.items.length > 1 ? 's are' : ' is'} waiting in Incoming. Accept the ones you want as tasks.`]);
  if (!p.planned) out.push(['assist', 'Assist opens when you go in, with a short tour: six things it does, each tried on your own tasks.']);
  out.push(['plus', has('school')
    ? 'Press Q and type a task the way you’d say it: “Bio lab report Thursday 4pm for 2h #Biology”.'
    : 'Press Q and type a task the way you’d say it: “Call Sam tomorrow at 2pm for 30m”.']);
  if (has('work') || has('school')) out.push(['zap', 'Type /timeblock in Assist and it fits your tasks into the hours you just set.']);
  if (has('work')) out.push(['dailyBrief', 'Start the day with /brief: what matters today, and what can wait.']);
  if (has('side')) out.push(['shield', 'Give a project a goal and a deadline, and /review finds the holes in the plan.']);
  if (has('life')) out.push(['upcoming', 'Drag tasks between days in Upcoming when plans change.']);
  out.push(['mic', 'Assist can listen too: press the mic in the panel and ramble.']);
  return out.slice(0, 4);
}
function stepDone() {
  return {
    content: [...head('You’re set', 'A few things worth trying first:'),
      el('div', { class: 'ob-tips' }, ...tips().map(([ic, text]) => el('div', { class: 'ob-tip' }, el('span', { class: 'ob-ico' }, icon(ic)), el('span', {}, text)))),
      memPreview(answerNotes())],
    actions: [
      p.planned ? null : el('button', { class: 'btn ghost', onClick: () => go(4) }, 'Back'),
      el('button', { class: 'btn primary', onClick: () => finish() }, 'Open Taskbook')].filter(Boolean),
  };
}

/* ------------------------------ leaving before Assist ------------------------------ */
/* Assist planning their week is what sets Taskbook apart, so leaving before it has (Skip setup, Esc, or Skip this with
   nothing written) asks once, saying what it would do. Going on with Assist is the button in focus; skipping anyway
   takes a second, deliberate press. */
let skipping = null;                                    // 'setup' or 'dump': which skip is being asked about

function askSkip(kind) {
  if (p.planned) { if (kind === 'setup') finish({ skipped: true }); else go(5); return; }   // the plan is made: nothing to lose
  skipping = kind;
  obCount('ob_skip_asked');
  draw();
}
/** They stayed. To Assist: the brain dump, unless Assist is already at work on it. */
function stay(toAssist) {
  const working = p.step === STEPS && !!ai;
  skipping = null;
  obCount('ob_skip_back');
  if (toAssist && !working && p.step !== 4) go(4);
  else draw();
}

const WHAT_ASSIST_DOES = [
  ['list', 'Turns your list into tasks, with dates, estimates and projects'],
  ['message', 'Asks about anything it would otherwise have to guess'],
  ['zap', 'Fits it all into your week, inside the hours you set'],
];
function stepSkip() {
  const leave = el('button', { class: 'btn ghost', onClick: () => { const k = skipping; skipping = null; if (k === 'dump') go(5); else finish({ skipped: true }); } },
    skipping === 'dump' ? 'Skip anyway' : 'Leave anyway');
  if (p.step === STEPS && ai) {                         // Assist is already at work on their list
    const n = ai.phase === 'review' ? chosen(ai).filter((a) => a.type !== 'project').length : 0;
    return {
      content: head('Leave without your plan?', ai.phase === 'review'
        ? `Assist has ${n} task${n === 1 ? '' : 's'} ready for you to look over, and your week is one click from planned.`
        : ai.phase === 'asking' ? 'Assist has a question or two for you, then it makes your tasks and plans your week.'
          : 'Assist is still reading your list. It takes about a minute.'),
      actions: [leave, el('button', { class: 'btn accent-fill', onClick: () => stay(false) }, 'Back to my plan')],
    };
  }
  return {
    content: [...head(skipping === 'dump' ? 'Skip planning with Assist?' : 'Leave before Assist plans your week?',
      'It’s the part that makes Taskbook worth having. Write down what’s on your plate, even three things, and in about a minute Assist:'),
    el('div', { class: 'ob-tips' }, ...WHAT_ASSIST_DOES.map(([ic, text]) => el('div', { class: 'ob-tip' }, el('span', { class: 'ob-ico' }, icon(ic)), el('span', {}, text)))),
    el('p', { class: 'ob-note' }, 'Nothing is added until you say yes, and you can change or undo all of it after.')],
    actions: [leave, el('button', { class: 'btn accent-fill', onClick: () => stay(true) }, skipping === 'dump' ? 'I’ll write a few' : 'Plan my week with Assist')],
  };
}

/* ------------------------------ finishing ------------------------------ */
/* "on weekdays", "every day", "Sunday to Friday" (a run, wrapping round the week), or the days listed. */
const daysText = (days) => {
  const set = new Set(days), k = [...set].sort().join(',');
  if (k === '1,2,3,4,5') return 'on weekdays';
  if (set.size === 7) return 'every day';
  if (k === '0,6') return 'at weekends';
  const first = [0, 1, 2, 3, 4, 5, 6].find((d) => set.has(d) && !set.has((d + 6) % 7));
  if (set.size > 2 && first !== undefined && [...Array(set.size)].every((_, i) => set.has((first + i) % 7))) {
    return `${DOW_FULL[first]} to ${DOW_FULL[(first + set.size - 1) % 7]}`;
  }
  return 'on ' + list([...set].sort().map((d) => DOW_FULL[d]));
};
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

const hoursNote = (h) => `Usually gets things done ${daysText(h.days)}, ${fmtTime(h.start)}–${fmtTime(h.end)}.`;
/** What their answers say, as Assist will keep it. */
function answerNotes() {
  const out = [];
  if (p.uses.length) out.push(`Uses Taskbook for ${list(USES.filter((u) => p.uses.includes(u.id)).map((u) => u.note))}.`);
  if (p.start && p.end && p.days?.length) out.push(hoursNote(p));
  return out;
}

/* What they said becomes Assist memory, as answers to its questions. Notes from an earlier run go first, so running
   it again replaces them rather than piling up. */
function remember() {
  for (const n of state.memory.notes.filter((x) => x.onboard)) removeNote(n.id);
  for (const text of answerNotes()) { const n = addNote(text, 'asked'); if (n) n.onboard = true; }
}

function finish({ skipped = false } = {}) {
  const planned = p.planned;
  obCount(skipped && !planned ? 'ob_skip' : 'ob_done');
  if (!skipped || planned) remember();
  state.settings.onboarded = true;
  forget();
  close();
  state.ui.view = { type: planned ? 'upcoming' : state.incoming.items.length ? 'incoming' : 'today' };
  state.ui.selectedTask = null;
  startTour({ planned });
  // Assist opens with the tour's first step written in (beside the plan, if there is one): "move the essay to
  // Friday", waiting for Enter. Someone who chose to skip gets the tour in the sidebar and nothing pushed at them.
  if (!skipped || planned) state.ui.aiPanel = { key: uid('ai'), run: null, ...(tourOn() ? { prime: primeFor(nextStep()) } : {}) };
  save(); emit();
}
