/* ---------------------------------------------------------------
   onboard.js — the guided start: a new account's first two minutes.

   An empty Inbox doesn't show what Taskbook does, so a new account is
   walked from nothing to a planned week, adapting to who it is:
   1. what it's for (school, work, a side project, life admin);
   2. when they get things done, with hours suggested from step 1,
      which the scheduler then plans inside;
   3. the connections that fit (Canvas for school, Gmail for work…);
   4. a brain dump, which Assist turns into tasks and projects;
   5. a few next steps, chosen from all of the above.
   Every step can be skipped. What they said is kept as Assist memory
   (source 'asked'), so every model prompt fits them from then on.
   A connection that leaves for Google's consent screen comes back to
   the same step: progress is kept in sessionStorage until the end.
   Runs once per account (settings.onboarded, synced); Settings →
   General and taskbook.onboard() run it again.
   --------------------------------------------------------------- */
import { el, icon, DOW, DOW_FULL, fmtTime, hhmmToMin, logoMark } from '../util.js';
import { state, save, emit, addNote, removeNote, addTask, addProject, addLabel, getLabel, snapshot } from '../store.js';
import { sync } from '../sync.js';
import { enter, leave } from './motion.js';
import { toast } from './shell.js';
import { canvasMeta, connectCanvas, onCanvasChange } from '../canvas.js';
import { gcal, connectGcal, onGcalChange } from '../gcal.js';
import { gmailConnected, connectGmail, onGmailChange } from '../gmail.js';
import { todoist, connectTodoist, onTodoistChange } from '../todoist.js';
import { voiceSupported, listen } from './voice.js';
import { llmReady } from '../ai/engine.js';
import { parseQuickAdd } from '../nlp.js';
import { askAI } from './aipanel.js';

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
const fresh = () => ({ step: 1, uses: [], preset: null, start: null, end: null, days: null, dump: '' });
let p = fresh();
const keep = () => { try { sessionStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: no resume, nothing else lost */ } };
const restore = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } };
const forget = () => { try { sessionStorage.removeItem(KEY); } catch { /* as above */ } };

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
    if (resumed) { p = { ...fresh(), ...resumed }; open(); return; }
    if (!state.settings.onboarded && !state.tasks.length) open();
  }, 300);
}

/** Run it again (Settings → General, taskbook.onboard()). */
export function runOnboarding() { p = fresh(); open(); }

function open() {
  if (node) return;
  node = el('div', { class: 'ob', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Taskbook' });
  stepEl = el('div', { class: 'ob-step' });
  footEl = el('div', { class: 'ob-foot' });
  node.append(
    el('div', { class: 'ob-top' },
      el('span', { class: 'ob-brand' }, logoMark(24), el('span', {}, 'Taskbook')),
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn ghost sm', onClick: () => finish({ skipped: true }) }, 'Skip setup')),
    el('div', { class: 'ob-card' }, stepEl, footEl));
  node.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); finish({ skipped: true }); } });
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
  unwatch.forEach((f) => f()); unwatch = [];
  document.body.classList.remove('onboarding');
  if (node) leave(node, { ms: 220 });
  node = null;
}

function go(step) {
  p.step = Math.max(1, Math.min(STEPS, step));
  keep();
  draw();
  node?.querySelector('.ob-card')?.scrollTo?.({ top: 0 });
}

function draw() {
  if (!node) return;
  const body = [stepUses, stepHours, stepConnect, stepDump, stepDone][p.step - 1]();
  // replaceChildren would write a null out as the word "null", so the optional pieces are filtered first
  stepEl.replaceChildren(...[el('div', { class: 'ob-count' }, `${p.step} of ${STEPS}`), ...body.content].filter(Boolean));
  footEl.replaceChildren(...[
    el('div', { class: 'ob-dots', 'aria-hidden': 'true' }, ...Array.from({ length: STEPS }, (_, i) => el('i', { class: i + 1 === p.step ? 'on' : i + 1 < p.step ? 'done' : '' }))),
    el('span', { class: 'spacer' }),
    p.step > 1 && p.step < STEPS ? el('button', { class: 'btn ghost', onClick: () => go(p.step - 1) }, 'Back') : null,
    ...body.actions].filter(Boolean));
  setTimeout(() => (stepEl.querySelector('[data-autofocus]') || footEl.querySelector('.btn.primary'))?.focus({ preventScroll: true }), 40);
}

const head = (title, sub) => [el('h1', { class: 'ob-title' }, title), sub ? el('p', { class: 'ob-sub' }, sub) : null];

/* 1 ------------------------------ what it's for ------------------------------ */
function stepUses() {
  const tiles = USES.map((u) => el('button', {
    class: 'ob-tile' + (p.uses.includes(u.id) ? ' on' : ''), type: 'button', 'aria-pressed': String(p.uses.includes(u.id)),
    onClick: () => { p.uses = p.uses.includes(u.id) ? p.uses.filter((x) => x !== u.id) : [...p.uses, u.id]; keep(); draw(); },
  }, el('span', { class: 'ob-ico' }, icon(u.icon)), el('span', { class: 'ob-tile-t' }, u.name), el('span', { class: 'ob-tile-d' }, u.desc),
    el('span', { class: 'ob-tick' }, icon('check'))));
  return {
    content: [...head('What will you use Taskbook for?', 'Pick any. It decides what Taskbook suggests from here, and Assist remembers it.'),
      el('div', { class: 'ob-grid' }, ...tiles)],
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
        : 'Pick at least one day, with an end after the start.')],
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
  const label = () => (p.dump.trim() ? 'Continue' : 'Skip this');
  const cont = el('button', { class: 'btn primary', onClick: () => { hush?.(); go(5); } }, label());
  const area = el('textarea', {
    class: 'inp ob-dump', rows: 7, value: p.dump, 'data-autofocus': '', 'aria-label': 'Everything on your plate',
    placeholder: DUMP_PH[first] || 'Finish the report by Thursday\nCall the dentist\nGroceries on Saturday\nPlan the trip in June',
    onInput: (e) => { p.dump = e.target.value; keep(); cont.textContent = label(); },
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
            area.value = base + (text || ''); p.dump = area.value; keep(); cont.textContent = label();
            mic.classList.remove('on'); mic.replaceChildren(icon('mic'), 'Say it instead');
          },
        });
        hush = () => l.stop();
      },
    }, icon('mic'), 'Say it instead');
    tools.push(mic);
  }
  return {
    content: [...head('What’s on your plate?', 'Get it all out of your head: due dates, errands, half-ideas. One per line, or just ramble. Assist sorts it into tasks and projects.'),
      area, tools.length ? el('div', { class: 'ob-tools' }, ...tools) : null],
    actions: [cont],
  };
}

/* 5 ------------------------------ next steps ------------------------------ */
function tips() {
  const out = [];
  const has = (u) => p.uses.includes(u);
  if (p.dump.trim()) out.push(['assist', llmReady() ? 'Assist is turning what you wrote into tasks. Look it over in the panel, and say if anything’s off.' : 'What you wrote goes in as tasks, one per line.']);
  if (state.incoming.items.length) out.push(['incoming', `${state.incoming.items.length} item${state.incoming.items.length > 1 ? 's are' : ' is'} waiting in Incoming. Accept the ones you want as tasks.`]);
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
      el('div', { class: 'ob-tips' }, ...tips().map(([ic, text]) => el('div', { class: 'ob-tip' }, el('span', { class: 'ob-ico' }, icon(ic)), el('span', {}, text))))],
    actions: [
      el('button', { class: 'btn ghost', onClick: () => go(4) }, 'Back'),
      el('button', { class: 'btn primary', onClick: () => finish() }, 'Open Taskbook')],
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

/* What they said becomes Assist memory, as answers to its questions. Notes from an earlier run go first, so running
   it again replaces them rather than piling up. */
function remember() {
  for (const n of state.memory.notes.filter((x) => x.onboard)) removeNote(n.id);
  const add = (text) => { const n = addNote(text, 'asked'); if (n) n.onboard = true; };
  if (p.uses.length) add(`Uses Taskbook for ${list(USES.filter((u) => p.uses.includes(u.id)).map((u) => u.note))}.`);
  if (p.start && p.end && p.days?.length) add(`Usually gets things done ${daysText(p.days)}, ${fmtTime(p.start)}–${fmtTime(p.end)}.`);
}

function finish({ skipped = false } = {}) {
  if (!skipped) remember();
  state.settings.onboarded = true;
  const dump = skipped ? '' : p.dump.trim();
  forget();
  close();
  state.ui.view = { type: state.incoming.items.length ? 'incoming' : 'today' };
  state.ui.selectedTask = null;
  save(); emit();
  if (!dump) { if (!skipped) toast('You’re set. Press Q to add a task any time.'); return; }
  if (llmReady()) {
    askAI(dump, {
      prompt: `I just set up Taskbook, and this is everything on my plate right now:\n\n${dump}\n\nTurn it into tasks, grouped into projects where several belong together, with the dates, times and estimates I mentioned.`,
      followUp: true,                                      // they have just answered questions; this one goes ahead
    });
    return;
  }
  // no model to read it: each line goes in the way quick add would read it
  snapshot('add tasks');
  let n = 0;
  for (const line of dump.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const q = parseQuickAdd(line);
    if (!q.content.trim()) continue;
    const pid = q._newProject ? addProject({ name: q._newProject }).id : q.projectId;
    q.labels.forEach((l) => { if (!getLabel(l)) addLabel(l); });
    addTask({ content: q.content, projectId: pid, priority: q.priority, labels: q.labels, due: q.due, duration: q.duration, deadline: q.deadline }, { silent: true });
    n++;
  }
  save(); emit();
  toast(`Added ${n} task${n === 1 ? '' : 's'}. Press Q to add more.`);
}
