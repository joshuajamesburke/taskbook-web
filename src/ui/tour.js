/* ---------------------------------------------------------------
   tour.js — getting to know Assist by using it.

   The guided start shows Assist planning a week; this shows the rest
   of what it does, on the user's own tasks rather than in a slideshow.
   Six things, each a real use: Try it opens Assist with the command and
   its context already written (the task to break down, the sentence to
   finish), a card above the composer says why it is worth doing, and
   the step is ticked only once it has actually run. Then the card
   offers the next one, so the tour keeps going from inside Assist.

   Starts when the guided start ends (settings.tour, synced, so a second
   device carries on where the first left off), lives in the sidebar
   until every step is done or it is hidden, and can be brought back from
   Settings → General. A setup that planned the week has already run
   /timeblock, so that step starts ticked.
   --------------------------------------------------------------- */
import { el, icon, fmtDate, addDays, today, uid } from '../util.js';
import { state, save, emit } from '../store.js';
import { count } from '../metrics.js';
import { menu, confirmDialog } from './shell.js';

export const STEPS = [
  { id: 'ask', icon: 'message', title: 'Change things in your own words',
    why: 'Tell Assist what changed and it edits your tasks for you. Anything it changes can be undone.' },
  { id: 'breakdown', cmd: '/breakdown', icon: 'breakdown', title: 'Break a big task into steps',
    why: 'It splits a task into sized steps, in order, so it is obvious where to start.' },
  { id: 'timeblock', cmd: '/timeblock', icon: 'zap', title: 'Plan your week',
    why: 'It fits your tasks into your working hours, around what is already on your calendar.' },
  { id: 'review', cmd: '/review', icon: 'shield', title: 'Find the holes in your plan',
    why: 'It checks for too much on one day, missing steps and deadlines that won’t hold, each with a one-click fix.' },
  { id: 'brief', cmd: '/brief', icon: 'dailyBrief', title: 'Start the day with a brief',
    why: 'What matters today, what slipped, and where to begin.' },
  { id: 'remember', icon: 'brain', title: 'Teach it how you work',
    why: 'Tell it once, and every plan it makes after that follows it.' },
];
const byId = Object.fromEntries(STEPS.map((s) => [s.id, s]));

const tour = () => state.settings.tour;
export const tourDone = (id) => !!tour()?.done?.includes(id);
/** Showing: started, not hidden, not finished. */
export const tourOn = () => { const t = tour(); return !!t && !t.hidden && t.done.length < STEPS.length; };
export const nextStep = () => STEPS.find((s) => !tourDone(s.id))?.id || null;

/** When the guided start ends. Starting again (Settings) clears it; a tour already under way is left as it is. */
export function startTour({ planned = false } = {}) {
  if (tour()) return;
  state.settings.tour = { done: planned ? ['timeblock'] : [], hidden: false };
  count('tour_start');
  if (planned) count('tour_timeblock');
  save();
}
export function restartTour() {
  state.settings.tour = { done: [], hidden: false };
  save(); emit();
}

/** A step has really run. Returns true the first time, so the caller can say what's next. */
export function tourDid(id) {
  const t = tour();
  if (!t || t.hidden || !byId[id] || t.done.includes(id)) return false;
  t.done.push(id);
  count(`tour_${id}`);
  if (tourFinished()) count('tour_done');
  save(); emit();
  return true;
}
export const tourFinished = () => tour()?.done.length === STEPS.length;

/* ------------------------------ what Try it writes ------------------------------ */
const open = () => state.tasks.filter((t) => !t.completed);
const quoted = (s) => `“${s.length > 60 ? s.slice(0, 59) + '…' : s}”`;

/** The words a step starts with, from the user's own tasks where there are some. */
export function primeFor(id) {
  const s = byId[id];
  if (id === 'ask') {
    const dated = open().filter((t) => t.due?.date && !t.due.recurring).sort((a, b) => a.due.date.localeCompare(b.due.date));
    const t = dated.find((x) => x.due.date >= today()) || dated[0];
    const day = t ? fmtDate(addDays(t.due.date < today() ? today() : t.due.date, 1)) : '';
    const text = t ? `Move ${quoted(t.content)} to ${/^(Today|Tomorrow)$/.test(day) ? day.toLowerCase() : day}`
      : open().length ? `Make ${quoted(open()[0].content)} due tomorrow at 10am`
      : 'Remind me to call the dentist tomorrow at 10am';
    return { step: id, text, hint: 'Press Enter to send it, or say it your own way.' };
  }
  if (id === 'breakdown') {
    // the biggest thing they have that isn't already in steps
    const kids = new Set(state.tasks.filter((t) => t.parentId).map((t) => t.parentId));
    const big = open().filter((t) => !t.parentId && !kids.has(t.id))
      .sort((a, b) => (b.duration || 0) - (a.duration || 0) || b.content.length - a.content.length)[0];
    return { step: id, cmd: s.cmd, text: big?.content || '', hint: big ? 'Press Enter to run it. Any task can go after /breakdown.' : 'Type a task’s name, then press Enter.' };
  }
  if (id === 'remember') return { step: id, text: 'Remember that I ', hint: 'Finish the sentence, like “focus best before noon” or “never work on Sundays”, then press Enter.' };
  return {
    step: id, cmd: s.cmd, text: '',
    hint: { timeblock: 'Press Enter to run it. Add a project or “next 3 days” to narrow it.',
      review: 'Press Enter to run it. Add a project’s name to check just that one.',
      brief: 'Press Enter to run it. Add “tomorrow” for tomorrow’s.' }[id],
  };
}

/** Opens Assist with a step written in, waiting for Enter. */
export function tryStep(id) {
  count('tour_try');
  const p = state.ui.aiPanel || {};
  state.ui.aiPanel = { key: p.key || uid('ai'), run: null, prime: primeFor(id) };
  if (window.matchMedia?.('(max-width:900px)').matches) state.ui.drawer = false;
  emit();
}

/* ------------------------------ the sidebar card ------------------------------ */
export function tourCard() {
  if (!tourOn()) return null;
  const done = tour().done.length, next = nextStep();
  return el('div', { class: 'sb-tour', role: 'group', 'aria-label': 'Get to know Assist' },
    el('div', { class: 'sbt-h' },
      el('span', { class: 'sbt-t' }, 'Get to know Assist'),
      el('span', { class: 'sbt-n' }, `${done}/${STEPS.length}`),
      el('button', { class: 'iconbtn xs', title: 'Tour options', 'aria-label': 'Tour options', onClick: (e) => menu(e.currentTarget, [
        { label: 'Hide the tour', icon: 'x', onClick: hideTour },
      ]) }, icon('more'))),
    el('div', { class: 'sbt-bar', 'aria-hidden': 'true' }, el('i', { style: { width: `${Math.round((done / STEPS.length) * 100)}%` } })),
    ...STEPS.map((s) => {
      const on = tourDone(s.id);
      return el('button', {
        class: 'sbt-step' + (on ? ' done' : '') + (s.id === next ? ' next' : ''), type: 'button',
        title: on ? `${s.title} (done). Try it again` : `${s.title}: ${s.why}`,
        onClick: () => tryStep(s.id),
      }, el('span', { class: 'sbt-c' }, on ? icon('check') : null), el('span', { class: 'sbt-l' }, s.title),
      s.id === next ? el('span', { class: 'sbt-go' }, 'Try it') : null);
    }));
}

async function hideTour() {
  const ok = await confirmDialog({
    title: 'Hide the Assist tour?',
    message: 'You can bring it back any time from Settings → General.',
    confirmLabel: 'Hide it',
  });
  if (!ok) return;
  tour().hidden = true;
  count('tour_hide');
  save(); emit();
}

/* ------------------------------ the card in Assist ------------------------------ */
/** Above the composer while a step is being tried: why it matters, then, once it has run, what's next. */
export function tourCoach(stepId, { onTry, onClose }) {
  const s = byId[stepId];
  if (!s || !tour()) return null;
  const n = tour().done.length;
  const close = el('button', { class: 'iconbtn xs', type: 'button', 'aria-label': 'Close the tour card', title: 'Not now', onClick: onClose }, icon('x'));
  if (!tourDone(stepId)) {
    const p = primeFor(stepId);
    return el('div', { class: 'tour-coach', role: 'note' },
      el('div', { class: 'tc-h' }, el('span', { class: 'tc-k' }, `Assist tour · ${STEPS.indexOf(s) + 1} of ${STEPS.length}`), close),
      el('div', { class: 'tc-t' }, s.title),
      el('div', { class: 'tc-d' }, s.why),
      el('div', { class: 'tc-hint' }, p.hint));
  }
  const next = nextStep();
  if (!next) {
    return el('div', { class: 'tour-coach done', role: 'status' },
      el('div', { class: 'tc-h' }, el('span', { class: 'tc-k' }, icon('check'), 'Tour finished'), close),
      el('div', { class: 'tc-d' }, 'That’s everything Assist does. It’s one press of A away, from anywhere in Taskbook.'));
  }
  const ns = byId[next];
  return el('div', { class: 'tour-coach done', role: 'status' },
    el('div', { class: 'tc-h' }, el('span', { class: 'tc-k' }, icon('check'), `Done · ${n} of ${STEPS.length}`), close),
    el('div', { class: 'tc-t' }, `Next: ${ns.title}`),
    el('div', { class: 'tc-d' }, ns.why),
    el('div', { class: 'tc-f' },
      el('button', { class: 'btn sm accent-fill', type: 'button', onClick: () => { count('tour_try'); onTry(next); } }, 'Try it'),
      el('button', { class: 'btn sm ghost', type: 'button', onClick: onClose }, 'Later')));
}
