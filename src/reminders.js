/* ---------------------------------------------------------------
   reminders.js — the app speaking up: a notification before a timed
   task or a time block starts, and a short summary each morning.

   There is no stored list of reminders. They are worked out from the
   tasks every time (`upcoming`), the way the calendar and Todoist
   mirrors diff rather than hook mutations, so anything that moves a
   task moves its reminder with no call from here.

   Two ways one gets shown:
   - While Taskbook is open in any tab, a timer here fires it.
   - With Taskbook closed, the Worker sends it as a push (sw.js shows
     it). For that the next week's reminders are uploaded whenever
     they change, from any signed-in device, since the laptop is where
     the plan is made and the phone is what buzzes. A deployment
     without the push secrets answers 501 and only the first way runs.

   Both use the reminder's key as the notification tag, so the same
   one arriving twice replaces itself instead of stacking. Permission,
   this device's off switch and what has already fired are per device,
   in localStorage; the settings (how long before, the morning time)
   are in state and sync. This file also owns the service worker and
   the install prompt, which reminders on a phone depend on.
   --------------------------------------------------------------- */
import { count } from './metrics.js';
import { today, addDays, fmtTime } from './util.js';
import { state, getTask, onSave, emit } from './store.js';
import { sync, onSyncChange, supabaseToken } from './sync.js';
import { toast } from './ui/shell.js';

const KEY = 'taskbook.remind';   // {off, asked, fired: {key: at}, endpoint}
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const write = (m) => { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* private mode */ } };

const GRACE = 3 * 60e3;          // opened a moment late, a reminder still shows; later than this it would only confuse
// TODO(reminders-horizon): the Worker only knows what a device uploaded, so a week with no device opened ends push
// reminders until one is. docs/known-gaps.md #2.
const HORIZON_DAYS = 7;          // how far ahead the Worker is told about
const MAX_SENT = 100;            // the Worker's limit too (MAX_REMINDERS): a week of reminders, with room

// The choices offered for "remind me": the ones calendar apps offer, which people already know how to pick between.
export const OFFSETS = [0, 5, 10, 15, 30, 60, 120, 1440];
export const offsetLabel = (m) => (m === 0 ? 'When it starts' : m < 60 ? `${m} minutes before` : m === 60 ? '1 hour before' : m < 1440 ? `${m / 60} hours before` : '1 day before');
const inWords = (m) => (m === 0 ? 'now' : m < 60 ? `in ${m} minutes` : m === 60 ? 'in 1 hour' : m < 1440 ? `in ${m / 60} hours` : 'tomorrow');

/** Minutes before the start this task reminds at, or null for no reminder. Its own choice beats the default. */
export function offsetFor(t) {
  if (t.remind === false) return null;
  if (Number.isFinite(t.remind)) return t.remind;
  return Number.isFinite(state.settings.remindBefore) ? state.settings.remindBefore : null;
}
export const hasTime = (t) => !!(t.due?.date && t.due.time) || !!(t.timeBlock || []).length;

/* ---------------- what is coming ---------------- */
const stamp = (iso) => new Date(iso).getTime();   // 'YYYY-MM-DDTHH:MM' with no zone is local time, which is what a due time means

/** Every reminder falling between `from` and `days` later, soonest first: {key, at, title, body, task}. */
export function upcoming(from = Date.now(), days = HORIZON_DAYS) {
  const to = from + days * 864e5, out = [], s = state.settings;
  const add = (r) => { if (r.at >= from && r.at <= to) out.push(r); };

  for (const t of state.tasks) {
    if (t.completed) continue;
    const mins = offsetFor(t);
    if (mins == null) continue;
    const title = String(t.content || 'Untitled task').slice(0, 110);
    const dueAt = t.due?.date && t.due.time ? `${t.due.date}T${t.due.time.slice(0, 5)}` : null;
    if (dueAt) {
      add({ key: `${t.id}@${dueAt}-${mins}`, at: stamp(dueAt) - mins * 60e3, title, task: t.id,
        body: mins ? `At ${fmtTime(t.due.time)}, ${inWords(mins)}` : `Now, ${fmtTime(t.due.time)}` });
    }
    if (s.remindBlocks === false) continue;
    for (const b of t.timeBlock || []) {
      const start = String(b.start || '').slice(0, 16);
      if (!start || start === dueAt) continue;       // the due time already speaks for this moment
      add({ key: `${t.id}@${start}-${mins}`, at: stamp(start) - mins * 60e3, title, task: t.id,
        body: `Time block ${fmtTime(start.slice(11))} to ${fmtTime(String(b.end || '').slice(11, 16))}, ${inWords(mins)}` });
    }
  }

  // The morning summary. Written now for each of the coming days, as it will read on that day; any edit rewrites it.
  if (/^\d\d:\d\d$/.test(s.remindDaily || '')) {
    const now = today(), open = state.tasks.filter((t) => !t.completed);
    for (let i = 0; i < days + 1; i++) {
      const day = addDays(now, i);
      const due = open.filter((t) => t.due?.date === day || (t.timeBlock || []).some((b) => String(b.start).slice(0, 10) === day));
      const late = i === 0 ? open.filter((t) => t.due?.date && t.due.date < day).length : 0;   // tomorrow's overdue isn't knowable today
      if (!due.length && !late) continue;                                                      // an empty day gets no buzz
      const first = [...due].sort((a, b) => (a.due?.time || '99').localeCompare(b.due?.time || '99') || (a.priority || 4) - (b.priority || 4));
      const names = first.slice(0, 3).map((t) => String(t.content).slice(0, 40) + (t.due?.date === day && t.due.time ? ` at ${fmtTime(t.due.time)}` : ''));
      const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
      add({ key: `day@${day}`, at: stamp(`${day}T${s.remindDaily}`), task: null,
        title: [due.length ? `${plural(due.length, 'task')} today` : '', late ? `${late} overdue` : ''].filter(Boolean).join(', '),
        body: names.join(' · ') + (due.length > 3 ? ` and ${due.length - 3} more` : '') || 'Open Taskbook to sort them out.' });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/* ---------------- this device ---------------- */
const listeners = new Set();
export const onRemindChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => listeners.forEach((f) => f());

export const remind = {
  supported: 'Notification' in window,
  push: null,          // null: not asked yet · true: the Worker sends them when Taskbook is closed · false: only while it is open
  installable: false,  // the browser has offered an install prompt
  // An iPhone only allows notifications from a web app on the Home Screen, so the tab has to say that instead of offering a switch.
  ios: /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  get installed() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; },
  get permission() { return this.supported ? Notification.permission : 'unsupported'; },
  get on() { return this.permission === 'granted' && !read().off; },
};

const swReady = () => (navigator.serviceWorker ? navigator.serviceWorker.ready : Promise.reject(new Error('no service worker')));

function openTask(id) {
  if (id && getTask(id)) import('./ui/detail.js').then((m) => m.openDetail(id));
  else { state.ui.view = { type: 'today' }; emit(); }
}

async function notify(r) {
  const opts = { body: r.body, tag: r.key, icon: '/logo/icon-192.png', data: { task: r.task } };
  try { (await swReady()).showNotification(r.title, opts); return; } catch { /* no worker here: the page's own notification */ }
  try {
    const n = new Notification(r.title, opts);
    n.onclick = () => { window.focus(); openTask(r.task); n.close(); };
  } catch { /* Android only allows the service worker's kind */ }
}

function show(r) {
  count('remind_fired');
  const looking = document.visibilityState === 'visible' && document.hasFocus();
  // Someone looking at Taskbook gets it where they are looking. With push on, the push is about to show the same one.
  if (looking && !read().endpoint) {
    toast(`${r.title}: ${r.body.charAt(0).toLowerCase()}${r.body.slice(1)}`, { actionLabel: 'Open', action: () => openTask(r.task), ms: 12000 });
  } else if (!looking) notify(r);
}

let settled = false;
function check() {
  // sync.ready can arrive without a change event, so the first tick that sees it sets push up
  if (!settled && sync.user && sync.ready) { settled = true; subscribe(); queueUpload(); }
  if (!remind.on) return;
  const now = Date.now(), m = read(), fired = m.fired || {};
  let dirty = false;
  for (const r of upcoming(now - GRACE, 1)) {
    if (r.at > now || fired[r.key]) continue;
    fired[r.key] = now; dirty = true;
    show(r);
  }
  for (const k of Object.keys(fired)) if (now - fired[k] > 2 * 864e5) { delete fired[k]; dirty = true; }
  if (dirty) write({ ...read(), fired });   // across tabs, the first to notice claims it
}

/* ---------------- push: reminders with Taskbook closed ---------------- */
const b64ToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function api(path, body) {
  const t = await supabaseToken();
  if (!t) return null;
  const res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  return res.ok ? res.json().catch(() => ({})) : null;
}

let vapidKey = null;
/** Does this deployment send pushes at all? Anything but a key (a 501, the local server's 404) means no. */
async function findPush() {
  if (remind.push !== null) return remind.push;
  try {
    const res = await fetch('/api/push/key');
    const d = res.ok ? await res.json() : null;
    vapidKey = d?.key || null;
  } catch { vapidKey = null; }
  remind.push = !!vapidKey;
  changed();
  return remind.push;
}

/** Give the Worker somewhere to send to. Safe to call again: an existing subscription is reused. */
async function subscribe() {
  if (!remind.on || !sync.user || !('PushManager' in window) || !(await findPush())) return;
  try {
    const reg = await swReady();
    const sub = await reg.pushManager.getSubscription()
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(vapidKey) });
    const j = sub.toJSON();
    if (read().endpoint === j.endpoint && read().user === sync.user.id) return;
    if (await api('/api/push/subscribe', { endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth })) {
      write({ ...read(), endpoint: j.endpoint, user: sync.user.id });
      pausedUntil = 0; lastSent = null;
      queueUpload();
    }
  } catch (e) { console.warn('push subscription failed', e); }
}

async function unsubscribe() {
  try {
    const sub = await (await swReady()).pushManager.getSubscription();
    if (!sub) return;
    await api('/api/push/unsubscribe', { endpoint: sub.endpoint });   // signed out already? The dead endpoint is dropped on the next send
    await sub.unsubscribe();
  } catch { /* nothing to undo */ }
  const m = read(); delete m.endpoint; delete m.user; write(m);
}

/* The week ahead, sent whenever it changes. Any signed-in device sends it, whether or not it shows notifications
   itself; an account with no subscribed device is told so and stops asking for half an hour. */
let uploadTimer = null, lastSent = null, pausedUntil = 0;
function queueUpload() {
  clearTimeout(uploadTimer);
  uploadTimer = setTimeout(upload, 4000);
}
async function upload() {
  if (!sync.user || !sync.ready || !navigator.onLine || Date.now() < pausedUntil) return;
  if (!(await findPush())) return;
  const now = Date.now();
  const items = upcoming(now, HORIZON_DAYS).filter((r) => r.at > now).slice(0, MAX_SENT)
    .map((r) => ({ at: r.at, tag: r.key, title: r.title, body: r.body, task: r.task }));
  const sig = JSON.stringify(items);
  if (sig === lastSent) return;
  const res = await api('/api/push/schedule', { items }).catch(() => null);
  if (!res) return;
  lastSent = sig;
  if (res.subs === 0) { pausedUntil = now + 30 * 60e3; lastSent = null; }
}

/* ---------------- switching it on and off ---------------- */
/** Ask the browser (this must come from a click), then set up whatever this deployment can do. */
export async function enableReminders() {
  if (!remind.supported) return false;
  let p = Notification.permission;
  if (p === 'default') { try { p = await Notification.requestPermission(); } catch { p = 'denied'; } }
  if (p !== 'granted') { changed(); return false; }
  const m = read(); delete m.off; write({ ...m, asked: true });
  count('remind_on');
  await subscribe();
  changed(); emit();
  check();
  return true;
}
export async function disableReminders() {
  write({ ...read(), off: true });
  await unsubscribe();
  changed(); emit();
}

/** A reminder right now, through the same path a real one takes, so the user sees what they will get and where. */
export async function testReminder() {
  const r = { key: 'test', title: 'This is a Taskbook reminder', body: 'It will look like this before a timed task starts.', task: null };
  if (remind.push && read().endpoint && await api('/api/push/test')) return 'push';
  await notify(r);
  return 'local';
}

/* ---------------- install ---------------- */
let installEvent = null;
export async function install() {
  if (!installEvent) return false;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
  installEvent = null; remind.installable = false; changed();
  return outcome === 'accepted';
}

/** The one unprompted mention, the first time there is something a reminder would be for. */
function maybeOffer() {
  if (!remind.supported || remind.permission !== 'default' || read().asked) return;
  if (document.body.classList.contains('onboarding') || document.body.classList.contains('gated')) return;
  if (!upcoming(Date.now(), HORIZON_DAYS).some((r) => r.task)) return;
  write({ ...read(), asked: true });
  toast('Get a notification before a timed task starts?', { actionLabel: 'Turn on', action: () => enableReminders(), ms: 14000 });
}

export function startReminders() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('service worker unavailable', e));
    // What this page loaded, so the first visit is enough to open offline next time.
    const warm = () => swReady().then((reg) => reg.active?.postMessage({
      type: 'warm', urls: [location.pathname, ...performance.getEntriesByType('resource').map((r) => r.name)],
    })).catch(() => {});
    setTimeout(warm, 5000);
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type !== 'remind-open') return;
      count('remind_click');
      openTask(e.data.task);
    });
  }
  // A notification clicked with Taskbook closed opens it on /app?task=…
  const asked = new URLSearchParams(location.search).get('task');
  if (asked) {
    history.replaceState(null, '', location.pathname + location.hash);
    count('remind_click');
    setTimeout(() => openTask(asked), 300);
  }

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; remind.installable = true; changed(); });
  window.addEventListener('appinstalled', () => { installEvent = null; remind.installable = false; count('install'); changed(); });

  setInterval(check, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  check();

  onSave(() => { queueUpload(); setTimeout(maybeOffer, 1500); });
  let wasUser = sync.user?.id || null;
  onSyncChange(() => {
    const id = sync.user?.id || null;
    if (wasUser && !id) unsubscribe();          // signed out: this device must stop getting that account's reminders
    wasUser = id;
    if (id && sync.ready) { settled = true; subscribe(); queueUpload(); }
  });
  setTimeout(maybeOffer, 8000);
}
