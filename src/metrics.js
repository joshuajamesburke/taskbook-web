/* ---------------------------------------------------------------
   metrics.js — how much each part of Taskbook gets used, so what to
   improve can be decided on evidence.

   Only numbers leave: how many times something happened, and a few
   general facts (the snapshot in main.js). Never a title, a project
   name or anything said to Assist. The Worker keeps a closed list of
   what it accepts, as sanitize does for Assist, so a stray name here
   is dropped there rather than stored. Counts wait here and go in one
   small batch; a deployment with nowhere to record them answers 501
   and this goes quiet for the session.
   --------------------------------------------------------------- */
import { state, save, emit } from './store.js';
import { sync, supabaseToken } from './sync.js';
import { toast } from './ui/shell.js';

const FIRST_MS = 3000;      // soon after opening, so someone who looks and leaves is still counted
const EVERY_MS = 60000;     // counts are summed per day on the server, so a minute's delay loses nothing and keeps requests few

let pending = {}, timer = 0, sending = false, quiet = false, started = false;
let token = null;           // the last one seen: a page being closed has no time to ask for it
let lastInput = 0;
let measure = () => ({});

const on = () => state.settings.metrics !== false && !quiet;
/** Whether anything counted now would be recorded: a question whose answer goes nowhere shouldn't be asked. */
export const counting = on;
const schedule = (ms) => { if (!timer) timer = setTimeout(() => { timer = 0; flush(); }, ms); };

/** Note that something happened. `name` must be on the Worker's list or it is ignored there. */
export function count(name, n = 1) {
  if (!on() || !n) return;
  pending[name] = (pending[name] || 0) + n;
  schedule(EVERY_MS);
}

function putBack(counts) {
  for (const [k, n] of Object.entries(counts)) pending[k] = (pending[k] || 0) + n;
  schedule(EVERY_MS);
}

async function flush(leaving = false) {
  // a page going away doesn't wait for a batch still in flight: what came after it would be lost
  if (!started || !on() || (sending && !leaving) || !Object.keys(pending).length) return;
  if (!sync.user) { if (!leaving) schedule(EVERY_MS); return; }
  const counts = pending;
  pending = {};
  sending = true;
  try {
    if (!leaving) token = (await supabaseToken()) || token;
    if (!token) { putBack(counts); return; }
    const res = await fetch('/api/metrics', {
      method: 'POST',
      keepalive: leaving,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ counts, snapshot: measure() }),
    });
    if (res.status === 501 || res.status === 404) { quiet = true; pending = {}; return; }
    if (!res.ok) { putBack(counts); return; }
    if (!state.settings.metricsSeen) announce();
  } catch {
    putBack(counts);          // offline: they go with the next batch
  } finally {
    sending = false;
  }
}

/* Taskbook said it had no analytics when these accounts were made, so each is told once, and only when
   something is actually being recorded. */
function announce() {
  state.settings.metricsSeen = true;
  save(); emit();
  toast('Taskbook counts which features get used, never what your tasks say.', {
    actionLabel: 'Settings', ms: 12000,
    action: () => import('./ui/settings.js').then((m) => m.openSettings('general')),
  });
}

/** Begin once the app is open. `snapshot` returns the general facts sent with each batch. */
export function startMetrics(snapshot) {
  if (started) return;
  started = true;
  measure = snapshot;
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(true); });
  addEventListener('pagehide', () => flush(true));
  // how many, never what: an error's text can quote a task
  addEventListener('error', () => count('err_js'));
  addEventListener('unhandledrejection', () => count('err_js'));
  // a minute counts as active when the page was in front of them and they pressed or typed something in it
  const touched = () => { lastInput = Date.now(); };
  addEventListener('pointerdown', touched, { capture: true, passive: true });
  addEventListener('keydown', touched, { capture: true, passive: true });
  setInterval(() => { if (!document.hidden && Date.now() - lastInput < 60000) count('active_min'); }, 60000);
  count('open');
  clearTimeout(timer); timer = 0;
  schedule(FIRST_MS);
}

/** Send what is waiting now, before something takes the session away (signing out). */
export const flushMetrics = () => flush();

/** The switch in Settings. Off stops the counting and deletes what has been recorded for this account. */
export async function setMetrics(enabled) {
  state.settings.metrics = enabled;
  save(); emit();
  if (enabled) return;
  pending = {};
  try {
    const t = await supabaseToken();
    const res = t ? await fetch('/api/metrics/forget', { method: 'POST', headers: { authorization: `Bearer ${t}` } }) : null;
    if (res && !res.ok && res.status !== 501) throw new Error(String(res.status));
  } catch {
    toast('Counting is off, but what was recorded couldn’t be deleted just now. Turn it on and off again to retry.', { ms: 9000 });
  }
}
