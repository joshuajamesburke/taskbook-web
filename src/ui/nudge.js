/* ---------------------------------------------------------------
   nudge.js — now and then, after a task is finished, ask how long it
   really took. The answer is kept on the task (`actual`, in minutes)
   and memory.js turns those into the estimate calibration every model
   call sees, so Assist's durations drift toward the user's real pace.

   It sits with the toasts and offers durations to tap rather than a
   field to fill. It must stay occasional to be welcome: at most twice
   a day and three hours apart, only for estimated one-off tasks, and
   three ignored in a row pause it for a week. Those counts are kept
   per device, in localStorage.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { $, el, icon, fmtDur } from '../util.js';
import { state, getTask, updateTask } from '../store.js';
import { leave } from './motion.js';
import { toast } from './shell.js';
import { llmReady } from '../ai/engine.js';

const KEY = 'taskbook.nudge';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (m) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* private mode */ } };
const today = () => new Date().toDateString();

function allowed(t) {
  if (!state.settings.askActuals || !llmReady()) return false;     // only a model makes use of the answer
  if (!t || !t.duration || t.duration < 15 || t.due?.recurring || t.actual) return false;
  const m = read(), now = Date.now();
  if (m.pauseUntil && now < m.pauseUntil) return false;
  if (m.day === today() && (m.n || 0) >= 2) return false;
  return !m.lastAt || now - m.lastAt > 3 * 3600e3;
}

/** The planned time with the likely misses either side, rounded the way people say them. */
function choices(est) {
  const round = (x) => { const s = x >= 60 ? 15 : 5; return Math.max(5, Math.round(x / s) * s); };
  return [...new Set([round(est * 0.5), est, round(est * 1.5), round(est * 2)])];
}

export function maybeAskActual(id) {
  const t = getTask(id);
  if (!allowed(t)) return;
  const m = read();
  write({ ...m, day: today(), n: (m.day === today() ? m.n || 0 : 0) + 1, lastAt: Date.now() });

  const host = $('#toasts');
  const name = t.content.length > 36 ? t.content.slice(0, 35) + '…' : t.content;
  const node = el('div', { class: 'toast nudge', role: 'status' });
  let timer = null, answered = false;
  const close = () => {
    clearTimeout(timer);
    if (!answered) {                                   // ignored or dismissed: three in a row and it rests a week
      const cur = read(), misses = (cur.misses || 0) + 1;
      write(misses >= 3 ? { ...cur, misses: 0, pauseUntil: Date.now() + 7 * 864e5 } : { ...cur, misses });
    }
    if (!node.classList.contains('leaving')) leave(node, { ms: 170, reflow: true });
  };
  const pick = (mins) => {
    answered = true;
    write({ ...read(), misses: 0 });
    updateTask(t.id, { actual: mins });
    count('checkin_answered');
    close();
    toast(mins === t.duration ? 'Right on the estimate. Noted.' : `Noted: ${fmtDur(mins)}. Assist will size estimates closer to that.`);
  };
  node.append(
    el('span', { class: 'nudge-q' }, icon('clock'), `How long did “${name}” really take?`),
    ...choices(t.duration).map((mins) => el('button', { class: 'toast-action', onClick: () => pick(mins) },
      mins === t.duration ? `${fmtDur(mins)}, as planned` : fmtDur(mins))),
    el('button', { class: 'toast-dismiss', onClick: close, title: 'Not now', 'aria-label': 'Not now' }, icon('x')));
  host.append(node);
  timer = setTimeout(close, 15000);
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  node.addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(close, 4000); });
}
