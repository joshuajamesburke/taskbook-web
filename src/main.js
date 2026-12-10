/* ---------------------------------------------------------------
   main.js — bootstrap and the render loop.
   --------------------------------------------------------------- */
import { $, el, clamp } from './util.js';
import { rubber, reduced } from './ui/motion.js';
import { state, load, save, emit, subscribe } from './store.js';
import { count, startMetrics } from './metrics.js';
import { deviceInfo, noteSignedIn, isMember, visitCount } from './visit.js';
import { blank, demo, clearAll } from './seed.js';
import { renderSidebar } from './ui/sidebar.js';
import { renderMain } from './ui/views.js';
import { renderDetail } from './ui/detail.js';
import { renderAI } from './ui/aipanel.js';
import { installShortcuts } from './ui/shortcuts.js';
import { toast } from './ui/shell.js';
import { critique, provider, aiCorrected } from './ai/engine.js';
import { startSync, sync, hasStoredSession, onSyncChange, startTrial, isTrial } from './sync.js';
import { startTodoist, todoist } from './todoist.js';
import { startGcal, gcal } from './gcal.js';
import { startCanvas, canvasMeta } from './canvas.js';
import { startGmail, gmailConnected } from './gmail.js';
import { showGate, hideGate } from './ui/gate.js';
import { dragLock } from './ui/drag.js';
import { startOnboarding, runOnboarding } from './ui/onboard.js';
import { restartTour } from './ui/tour.js';
import { watchSaves } from './ui/save.js';
import { noteActiveDay, maybeAskRecommend } from './ui/nps.js';
import { startReminders, remind } from './reminders.js';

/* 'system' leaves the attribute off so the tokens' prefers-color-scheme block decides. */
export function applyTheme(theme) {
  if (theme === 'system' || !theme) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/* ------------------------------ boot ------------------------------ */
if (!load()) blank();
applyTheme(state.settings.theme);

const sidebar = $('#sidebar'), topbar = $('#topbar'), view = $('#view'), detail = $('#detail'), app = $('#app');

/* the drawer's tap-to-close backdrop, only present while it is open */
let scrim = null;
function paintScrim() {
  const want = !!state.ui.drawer && window.matchMedia('(max-width:900px)').matches;
  if (want && !scrim) {
    scrim = el('div', { class: 'drawer-scrim', onClick: () => { state.ui.drawer = false; emit(); } });
    document.body.append(scrim);
  } else if (!want && scrim) { scrim.remove(); scrim = null; }
}
window.addEventListener('resize', () => { if (!window.matchMedia('(max-width:900px)').matches && state.ui.drawer) { state.ui.drawer = false; } emit(); });

/* A redraw replaces every node — including the field someone is typing in
   and the panes they have scrolled. Blur never fires on a removed node, so
   without this a background sync landing mid-sentence would discard the
   sentence. Fields marked data-keep carry focus, caret and unsaved text
   across; scrollers marked data-scroll keep their place. */
function capture() {
  const active = document.activeElement;
  return {
    fields: [...document.querySelectorAll('[data-keep]')].map((n) => ({
      key: n.dataset.keep, value: n.value, edited: n.value !== n._initial, focused: n === active,
      a: n.selectionStart, b: n.selectionEnd, dir: n.selectionDirection,
    })),
    scrolls: [...document.querySelectorAll('[data-scroll]')].map((n) => ({ key: n.dataset.scroll, top: n.scrollTop, left: n.scrollLeft })),
  };
}
function restore({ fields, scrolls }) {
  const find = (attr, key) => document.querySelector(`[${attr}="${CSS.escape(key)}"]`);
  for (const s of scrolls) {
    const n = find('data-scroll', s.key);
    if (n) { n.scrollTop = s.top; n.scrollLeft = s.left; }
  }
  for (const f of fields) {
    const n = find('data-keep', f.key);
    if (!n) continue;
    if (f.edited && n.value !== f.value) { n.value = f.value; n.dispatchEvent(new Event('input')); }
    if (f.focused && document.activeElement !== n) {
      n.focus({ preventScroll: true });
      try { n.setSelectionRange(f.a, f.b, f.dir); } catch { /* not a text field */ }
    }
  }
}

let scrollTop = 0;
function render() {
  // a redraw mid-drag would rebuild the list out from under the pointer; it runs when the task is put down
  if (dragLock.active) { dragLock.pending = true; return; }
  scrollTop = view.scrollTop;
  const kept = capture();
  app.classList.toggle('sb-collapsed', !!state.ui.sidebarCollapsed);
  app.classList.toggle('drawer', !!state.ui.drawer);
  app.classList.toggle('assist-open', !!state.ui.aiPanel);
  paintScrim();
  renderSidebar(sidebar);
  renderMain(topbar, view);
  renderDetail(detail);
  renderAI();
  view.scrollTop = scrollTop;
  restore(kept);
}
/* --------------------------- usage counts --------------------------- */
/* Every render is a state change, so this is the one place that sees all the ways a view can change. */
let lastView = null, lastPanel = false;
function noteView() {
  const v = state.ui.view?.type;
  if (v && v !== lastView) { lastView = v; count(`view_${v}`); }
  if (!!state.ui.aiPanel !== lastPanel) { lastPanel = !lastPanel; if (lastPanel) count('assist_open'); }
}

const size = (n) => (n === 0 ? '0' : n < 10 ? '1-9' : n < 50 ? '10-49' : n < 200 ? '50-199' : '200+');
/* General facts that go with each batch. Sizes and yes/no, on the Worker's closed list: what is connected, never
   what came from it. The Assist figures are the honest test of it: do people finish what it makes, or rewrite it? */
function usageSnapshot() {
  const now = Date.now(), recent = (at, days) => at && now - at < days * 864e5;
  const ai = state.tasks.filter((t) => t.aiMeta?.generated && recent(t.aiMeta.at, 30));
  const meta = canvasMeta();
  return {
    engine: provider() || 'device',
    ...deviceInfo(),
    theme: state.settings.theme || 'system',
    tasks: size(state.tasks.filter((t) => !t.completed).length),
    projects: size(state.projects.filter((p) => !p.inbox && !p.archived).length),
    gcal: gcal.status !== 'off',
    todoist: todoist.status !== 'off',
    canvas: meta.feed || meta.token,
    gmail: gmailConnected(),
    remind: remind.on,
    installed: remind.installed,
    done_7: Math.min(5000, state.tasks.filter((t) => t.completed && recent(t.completedAt, 7)).length),
    ai_made_30: Math.min(5000, ai.length),
    ai_done_30: Math.min(5000, ai.filter((t) => t.completed).length),
    ai_fixed_30: Math.min(5000, ai.filter(aiCorrected).length),
    notes: Math.min(5000, state.memory.notes.length),
    trial: isTrial(),
  };
}

startSync();   // after boot, so loading and seeding never count as edits to upload

/* ------------------------ the sign-in gate ------------------------
   Taskbook needs an account. The app opens once this browser holds a session, and that is checked
   locally, so someone signed in gets straight in offline too. Until then the gate covers it: the
   store has loaded (and seeded a first run) so a sign-in can upload it, but nothing renders,
   listens for keys or talks to Todoist or Google. Signing out puts the gate back. */
let opened = false;
function open() {
  if (opened) return;
  opened = true;
  subscribe(render);
  subscribe(noteView);
  render();
  startMetrics(usageSnapshot);
  noteView();
  // how long until there was something to use; past half a minute it was a sign-in, not the load
  const loaded = performance.now();
  if (loaded < 30000) count(loaded < 1500 ? 'load_fast' : loaded < 4000 ? 'load_ok' : 'load_slow');
  // the end of the visitor funnel: this browser's first sign-in, and whether it made a new account (a trial starting
  // is counted too, and saving it is the sign-up)
  const signedIn = () => {
    const u = sync.user;
    if (!u) return;
    const providers = u.app_metadata?.providers || [u.app_metadata?.provider];
    noteSignedIn({ fresh: Date.now() - Date.parse(u.created_at || 0) < 30 * 60e3, provider: providers.includes('google') ? 'google' : 'email',
      trial: !!u.is_anonymous, saved: sync.saved });
  };
  onSyncChange(signedIn);
  signedIn();
  installShortcuts();
  startTodoist();
  startGcal();
  startCanvas();
  startGmail();
  startOnboarding();
  watchSaves();
  startReminders();
  setTimeout(autoReview, 1600);
  // a day of use, and on the third, after they've had a moment to get going, the one recommend question
  noteActiveDay();
  setTimeout(maybeAskRecommend, 25000);
}

// The landing page sends Sign in to /app?signin, which is the gate, and Get started to /app?try, which makes a trial
// (an account with no details yet) so a visitor sees their own week planned before being asked to sign up. Either
// flag only needs to come off the address. A browser that has had an account, or holds work of its own, gets the gate:
// its person most likely has an account already, and a trial would start them over.
const asked = new URLSearchParams(location.search);
if (asked.has('signin') || asked.has('try')) history.replaceState(null, '', location.pathname + location.hash);
const ownWork = () => state.tasks.length || state.projects.some((p) => !p.inbox) || state.labels.length || state.filters.length;
let trying = asked.has('try') && !hasStoredSession() && !isMember() && !ownWork();
let trialFailed = false;
if (trying) {
  startTrial().then(() => { trying = false; }, (e) => {
    console.warn('trial unavailable', e);
    if (trying) visitCount('trial_fail');      // once, whether this or the timeout below gives up first
    trying = false; trialFailed = true;
    gate();
  });
}
// A sign-in link coming back, or one that failed (an expired or reused link says so here).
const back = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
let arriving = back.has('access_token') || back.has('code');
const failed = back.get('error_description');
let failShown = false;
if (failed) history.replaceState(null, '', location.pathname);
// a link that never resolves leaves the form usable, and so does a trial that never starts (the SDK's CDN unreachable)
setTimeout(() => {
  arriving = false;
  if (trying && !sync.user) { trying = false; trialFailed = true; visitCount('trial_fail'); }
  gate();
}, 8000);

function gate() {
  const signedIn = hasStoredSession() || !!sync.user;
  document.body.classList.toggle('gated', !signedIn);
  if (signedIn) {
    hideGate(); open();
    // a link that failed while a session was already here (a trial's save link that had expired, say)
    if (failed && !failShown) { failShown = true; toast(`${failed}.`, { ms: 9000 }); }
    return;
  }
  if (trying) return;      // a moment of blank paper while the trial's account is made
  showGate(failed ? { error: `${failed}. Send yourself a new link below.` }
    : arriving ? { note: 'Signing you in…' }
    : trialFailed ? { note: 'Trying Taskbook without an account isn’t available just now. Sign in to start; it takes a moment.', trial: false }
    : {});
}
onSyncChange(gate);
gate();

/* ------------------------ scroll shadow ------------------------ */
view.addEventListener('scroll', () => topbar.classList.toggle('scrolled', view.scrollTop > 4), { passive: true });

/* ------------------------ sidebar resize ------------------------
   The edge tracks the pointer 1:1 and gives way softly past the limits
   instead of stopping dead, then springs back to the limit on release.
   Double-click resets it, the arrow keys nudge it, and the width is kept
   per device. */
const resizer = $('#resizer');
// Narrower than 180 cuts project names to a few letters; wider than 420 takes more from the list than it gives.
// 256 is the design's width (--sb-w in app.css).
const SB_MIN = 180, SB_MAX = 420, SB_DEFAULT = 256;
const setSb = (w) => document.documentElement.style.setProperty('--sb-w', Math.round(w) + 'px');
// A critically damped spring run by hand: --sb-w is a plain custom property, so CSS
// can't interpolate it. Grabbing the edge again stops it where it is.
const settleSb = (from, to) => {
  if (reduced() || Math.abs(to - from) < 1) { setSb(to); return; }
  const w = (2 * Math.PI) / 0.24, t0 = performance.now();
  const step = (now) => {
    if (sbDrag) return;
    const t = (now - t0) / 1000, k = 1 - (1 + w * t) * Math.exp(-w * t);
    setSb(from + (to - from) * k);
    if (k < 0.998) requestAnimationFrame(step); else setSb(to);
  };
  requestAnimationFrame(step);
};
const commitSb = (w, animate) => {
  const to = clamp(Math.round(w), SB_MIN, SB_MAX);
  if (animate) settleSb(w, to); else setSb(to);
  state.ui.sidebarWidth = to;
  save();
};
if (state.ui.sidebarWidth) setSb(clamp(state.ui.sidebarWidth, SB_MIN, SB_MAX));

let sbDrag = null;
resizer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  try { resizer.setPointerCapture(e.pointerId); } catch { /* pointer already gone; moves still arrive on the resizer */ }
  const w = sidebar.getBoundingClientRect().width;
  sbDrag = { id: e.pointerId, offset: e.clientX - w };
  resizer.classList.add('dragging');
  document.body.classList.add('sb-resizing');
});
resizer.addEventListener('pointermove', (e) => {
  if (!sbDrag || e.pointerId !== sbDrag.id) return;
  setSb(rubber(e.clientX - sbDrag.offset, SB_MIN, SB_MAX, 240));
});
const endSb = (e) => {
  if (!sbDrag || (e && e.pointerId !== sbDrag.id)) return;
  sbDrag = null;
  resizer.classList.remove('dragging');
  document.body.classList.remove('sb-resizing');
  commitSb(sidebar.getBoundingClientRect().width, true);
};
resizer.addEventListener('pointerup', endSb);
resizer.addEventListener('pointercancel', endSb);
resizer.addEventListener('dblclick', () => commitSb(SB_DEFAULT, false));
resizer.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault(); e.stopPropagation();
  commitSb(sidebar.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 16 : -16), false);
});

/* --------------- proactive review of high-severity flaws --------------- */
/* Runs once a session, a moment after load, and only speaks up when the
   structural pass finds something that will actually cause a miss.      */
async function autoReview() {
  if (!state.settings.autoCritique) return;
  if (sessionStorage.getItem('tb.autocritique')) return;
  sessionStorage.setItem('tb.autocritique', '1');
  try {
    const withDeadline = state.projects.filter((p) => p.deadline && p.deadline >= new Date().toISOString().slice(0, 10));
    for (const p of withDeadline) {
      const res = await critique({ project: p });
      const high = res.findings.filter((f) => f.severity === 'high');
      if (!high.length) continue;
      toast(`${p.name}: ${high.length} problem${high.length > 1 ? 's' : ''} that will cause a miss`, {
        actionLabel: 'Review',
        action: () => import('./ui/aipanel.js').then((m) => m.openAI('critique', { projectId: p.id })),
        ms: 11000,
      });
      break;
    }
  } catch (e) { console.warn('auto-review failed', e); }
}

/* ------------------------ diagnostics ------------------------ */
window.taskbook = { state, save, emit, sync, todoist, demo, clear: clearAll, onboard: runOnboarding, tour: restartTour };
