/* ---------------------------------------------------------------
   gcal.js — Google Calendar. Time blocks go out to a calendar
   Taskbook creates for itself; moving or deleting one there comes
   back; and busy times across the user's calendars are read so the
   scheduler plans around them and they show in the calendar.
   Browser-only OAuth: an access token lasts an hour and can't be
   renewed without a click, so an expired session asks for one.
   --------------------------------------------------------------- */
import { ymd, pad, parseYmd, hhmmToMin, minToHhmm } from './util.js';
import { state, save, emit, onSave, getTask, getProject } from './store.js';
import { toast } from './ui/shell.js';
import { sync, supabaseToken, onGoogleGrant, calendarWasRequested } from './sync.js';

const API = 'https://www.googleapis.com/calendar/v3';
const GIS = 'https://accounts.google.com/gsi/client';
/**
 * The OAuth client belongs to the app, not to each user — client ids are public, like the Supabase
 * key in sync.js. Fill this in once and every user's setup is a single Connect click. Left empty,
 * Settings falls back to asking for one, which is only reasonable for a fork running on its own domain.
 */
const APP_CLIENT_ID = '843481769133-bf61b3mum709ndrtek5l28qrba3g7vqv.apps.googleusercontent.com';
// The narrowest set that works: write only to calendars this app made, see when the user is busy,
// and list which calendars exist so every one of them can be included. No event contents, ever.
const SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];
const META = 'taskbook.gcal';   // { connected, token, expiresAt, syncToken, known, busy, busyAt, calendars } — this browser only
const DELAY = 3000;
// How long to wait before looking again, backing off while nothing changes: a minute after activity,
// half an hour once the day has gone quiet. Any local edit or tab focus drops back to the first step.
const POLL_STEPS = [60000, 3 * 60000, 10 * 60000, 30 * 60000];
const BUSY_DAYS = 21;
const BUSY_TTL = 15 * 60000;
const CALENDARS_TTL = 60 * 60000;
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** status: 'off' | 'idle' | 'syncing' | 'expired' | 'error' */
export const gcal = { status: 'off', error: null, lastAt: null, server: false };   // server: the Worker holds the grant

const listeners = new Set();
export const onGcalChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function setStatus(s, error = null) {
  gcal.status = s;
  gcal.error = error;
  gcal.server = !!readMeta().server;
  listeners.forEach((f) => f());
}

const readMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } };
const patchMeta = (p) => writeMeta({ ...readMeta(), ...p });

const localIso = (d) => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* ---------------- sign-in ---------------- */
let gisLoading = null;
/** Load Google's sign-in library ahead of the click: the popup is blocked if the click has gone stale. */
export function preloadGis() {
  gisLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS; s.async = true;
    s.onload = () => resolve(window.google.accounts.oauth2);
    s.onerror = () => { gisLoading = null; reject(new Error('could not load Google sign-in')); };
    document.head.append(s);
  });
  return gisLoading;
}

/** The permissions to ask for when signing in with Google covers the calendar too. */
export const CALENDAR_SCOPES = SCOPES.join(' ');

/** True when this deployment has no app-wide client id and has to ask the user for one. */
export const needsOwnClientId = () => !APP_CLIENT_ID;

/**
 * When the user is signed in to Taskbook and this deployment runs the Worker, Google's refresh token
 * lives server-side: access tokens arrive on demand and nobody reconnects, ever. Both halves are
 * optional — without either, everything falls back to the browser-only flow below.
 */
async function serverCall(path, body = null) {
  const jwt = await supabaseToken();
  if (!jwt) return { available: false, reason: 'signed-out' };
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${jwt}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  catch { return { available: false, reason: 'offline' }; }
  // 501 = deployed without the secrets; anything not JSON = no Worker here at all (e.g. the local server)
  if (res.status === 501) return { available: false, reason: 'unconfigured' };
  if (!res.headers.get('content-type')?.includes('json')) return { available: false, reason: 'no-server' };
  return { available: true, ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

async function serverToken() {
  const r = await serverCall('/api/gcal/token');
  if (!r.available || !r.ok) return null;   // 404 means this account has not connected Google yet
  patchMeta({ connected: true, server: true, token: r.data.access_token, expiresAt: Date.now() + (Number(r.data.expires_in) - 60) * 1000 });
  return r.data.access_token;
}

/** A usable access token from wherever it can be had. */
const ensureToken = async () => currentToken() || await serverToken();

/** Must run from a click. `consent` forces the permission screen; '' reuses an earlier grant. */
export async function connectGcal({ prompt = '' } = {}) {
  // Preferred: hand off to Google through the Worker, which keeps the long-lived half.
  const viaServer = await serverCall('/api/gcal/start');
  if (viaServer.available && viaServer.ok && viaServer.data.url) {
    patchMeta({ server: true });
    location.href = viaServer.data.url;
    return;
  }
  const clientId = APP_CLIENT_ID || state.settings.gcalClientId?.trim();
  if (!clientId) throw new Error('add your OAuth client ID first');
  const oauth = await preloadGis();
  const res = await new Promise((resolve, reject) => {
    oauth.initTokenClient({
      client_id: clientId,
      scope: SCOPES.join(' '),
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r)),
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'the Google window was closed' : e.message || e.type || 'sign-in failed')),
    }).requestAccessToken({ prompt });
  });
  if (!oauth.hasGrantedAllScopes(res, ...SCOPES)) throw new Error('both calendar permissions are needed — tick them on the Google screen');
  patchMeta({ connected: true, token: res.access_token, expiresAt: Date.now() + (Number(res.expires_in) - 60) * 1000 });
  expiredToastShown = false;
  setStatus('idle');
  schedule(0);
}

export function disconnectGcal() {
  clearTimeout(pollTimer); pollTimer = null;
  const { token, server } = readMeta();
  if (server) serverCall('/api/gcal/disconnect').catch(() => {});   // revokes and forgets the stored grant
  else if (token) preloadGis().then((o) => o.revoke(token, () => {})).catch(() => {});
  clearTimeout(timer); timer = null;
  try { localStorage.removeItem(META); } catch { /* private mode */ }
  busyCache = null;
  // The calendar id and event links stay, so reconnecting the same account carries on without duplicates.
  setStatus('off');
  emit();
}

const currentToken = () => { const m = readMeta(); return m.token && m.expiresAt > Date.now() ? m.token : null; };

let expiredToastShown = false;
function markExpired() {
  patchMeta({ token: null });
  setStatus('expired');
  armRenewal();
  if (expiredToastShown) return;
  expiredToastShown = true;
  toast('Google Calendar sign-in expired', { actionLabel: 'Reconnect', action: () => connectGcal().catch((e) => toast(`Could not reconnect: ${e.message}`)), ms: 15000 });
}

/**
 * Google needs a real click before it will hand over a new token, so borrow the next one:
 * an hour-old session renews itself while the user carries on, with the toast as the fallback.
 */
let renewArmed = false;
function armRenewal() {
  const m = readMeta();
  if (renewArmed || !m.connected || m.server) return;   // the Worker renews on its own
  renewArmed = true;
  const onClick = async (e) => {
    if (!e.isTrusted) return;
    document.removeEventListener('click', onClick, true);
    renewArmed = false;
    try { await connectGcal({ prompt: '' }); }
    catch { /* leave it to the Reconnect button */ }
  };
  document.addEventListener('click', onClick, true);
}

/* ---------------- api ---------------- */
const expired = () => Object.assign(new Error('session expired'), { expired: true });

async function api(path, { method = 'GET', body, query } = {}) {
  const token = currentToken();
  if (!token) throw expired();
  const res = await fetch(`${API}${path}${query ? '?' + new URLSearchParams(query) : ''}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw expired();
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message || `Google returned HTTP ${res.status}`), { status: res.status });
  return data;
}
const gone = (e) => e.status === 404 || e.status === 410;

/* ---------------- the Taskbook calendar ---------------- */
let calendarChecked = false;
async function ensureCalendar() {
  const id = state.settings.gcalCalendarId;
  if (id && calendarChecked) return id;
  if (id) {
    try { await api(`/calendars/${encodeURIComponent(id)}`); calendarChecked = true; return id; }
    catch (e) { if (!gone(e)) throw e; }   // deleted in Google Calendar: make a fresh one
  }
  const cal = await api('/calendars', {
    method: 'POST',
    body: { summary: 'Taskbook', description: 'Time blocks scheduled by Taskbook. Move or delete one here and Taskbook follows.', timeZone: TZ },
  });
  state.settings.gcalCalendarId = cal.id;
  for (const t of state.tasks) delete t.gcal;   // links to the old calendar's events mean nothing now
  patchMeta({ syncToken: null, known: {} });
  calendarChecked = true;
  persist();
  return cal.id;
}

/* ---------------- out: time blocks → events ---------------- */
/** Blocks that should exist as events. A finished task keeps its past sessions and loses the future ones. */
function wantedBlocks(t) {
  const now = localIso(new Date());
  const blocks = (t.timeBlock || []).filter((b) => b?.start && b?.end);
  // A task with a time but no sessions is an appointment: it earns one event of its own.
  if (!blocks.length && state.settings.gcalTimedTasks && t.due?.date && t.due.time && !t.completed) {
    const start = hhmmToMin(t.due.time);
    const end = Math.min(1439, start + (t.duration || 30));   // never spill past midnight
    return [{ start: `${t.due.date}T${minToHhmm(start)}`, end: `${t.due.date}T${minToHhmm(end)}`, due: true }];
  }
  return blocks.filter((b) => !t.completed || b.end <= now)
    .map((b) => ({ start: b.start, end: b.end })).sort((a, b) => a.start.localeCompare(b.start));
}

const eventBody = (t, b) => ({
  summary: t.content || 'Untitled task',
  description: [getProject(t.projectId)?.name, 'Scheduled by Taskbook.'].filter(Boolean).join(' · '),
  start: { dateTime: `${b.start}:00`, timeZone: TZ },
  end: { dateTime: `${b.end}:00`, timeZone: TZ },
  extendedProperties: { private: { taskbookTask: t.id } },
});

/**
 * Pair wanted blocks with existing events: identical times first, then the rest in order (a move),
 * then create or delete whatever is left. Every writer replaces time blocks wholesale, so comparing
 * sets is the only identity that survives.
 */
async function pushChanges(cal) {
  const path = `/calendars/${encodeURIComponent(cal)}/events`;
  const failures = [];
  let changed = false;

  for (const t of state.tasks) {
    const want = wantedBlocks(t);
    const have = [...(t.gcal || [])].sort((a, b) => a.start.localeCompare(b.start));
    if (!want.length && !have.length) continue;

    const used = new Set(), kept = [], loose = [];
    for (const w of want) {
      const i = have.findIndex((h, k) => !used.has(k) && h.start === w.start && h.end === w.end);
      if (i >= 0) { used.add(i); kept.push(have[i]); } else loose.push(w);
    }
    const spare = have.filter((_, k) => !used.has(k));
    const moves = loose.splice(0, Math.min(loose.length, spare.length)).map((w, i) => [w, spare[i]]);
    const removes = spare.slice(moves.length);
    const next = [];

    for (const h of kept) {
      if (h.s === t.content) { next.push(h); continue; }
      try { await api(`${path}/${h.id}`, { method: 'PATCH', body: { summary: eventBody(t, h).summary } }); next.push({ ...h, s: t.content }); }
      catch (e) { if (!gone(e)) { failures.push(e.message); next.push(h); } }
    }
    for (const [w, h] of moves) {
      try { await api(`${path}/${h.id}`, { method: 'PATCH', body: eventBody(t, w) }); next.push({ id: h.id, ...w, s: t.content }); }
      catch (e) {
        if (gone(e)) loose.push(w);   // deleted on Google's side: create it again below
        else { failures.push(e.message); next.push(h); }
      }
    }
    for (const w of loose) {
      try { const ev = await api(path, { method: 'POST', body: eventBody(t, w) }); next.push({ id: ev.id, ...w, s: t.content }); }
      catch (e) { failures.push(e.message); }
    }
    for (const h of removes) {
      try { await api(`${path}/${h.id}`, { method: 'DELETE' }); }
      catch (e) { if (!gone(e)) { failures.push(e.message); next.push(h); } }
    }

    const before = JSON.stringify(t.gcal || []);
    if (next.length) t.gcal = next; else delete t.gcal;
    if (JSON.stringify(t.gcal || []) !== before) changed = true;
  }

  // Tasks deleted here: their events have nothing left to point at.
  const known = readMeta().known || {};
  for (const [taskId, ids] of Object.entries(known)) {
    if (getTask(taskId)) continue;
    for (const id of ids) {
      try { await api(`${path}/${id}`, { method: 'DELETE' }); }
      catch (e) { if (!gone(e)) failures.push(e.message); }
    }
  }
  patchMeta({ known: Object.fromEntries(state.tasks.filter((t) => t.gcal?.length).map((t) => [t.id, t.gcal.map((h) => h.id)])) });

  if (changed) { noteChange(); persist(); }
  if (failures.length) throw new Error(`${failures.length} calendar change${failures.length > 1 ? 's' : ''} failed: ${failures[0]}`);
}

/* ---------------- in: edits made in Google Calendar ---------------- */
async function pullChanges(cal) {
  const path = `/calendars/${encodeURIComponent(cal)}/events`;
  let syncToken = readMeta().syncToken;
  const baseline = !syncToken;   // the first read only establishes a starting point
  const events = [];
  let pageToken;
  try {
    do {
      const page = await api(path, { query: { ...(syncToken ? { syncToken } : {}), ...(pageToken ? { pageToken } : {}), maxResults: '250' } });
      events.push(...(page.items || []));
      pageToken = page.nextPageToken;
      if (page.nextSyncToken) syncToken = page.nextSyncToken;
    } while (pageToken);
  } catch (e) {
    if (e.status === 410) { patchMeta({ syncToken: null }); return; }   // token too old: next pass takes a fresh baseline
    throw e;
  }
  patchMeta({ syncToken });
  if (baseline) return;

  let changed = false;
  for (const ev of events) {
    const t = getTask(ev.extendedProperties?.private?.taskbookTask);
    const link = t?.gcal?.find((h) => h.id === ev.id);
    if (!t || t.completed || !link) continue;   // not ours, or our own delete coming back

    if (ev.status === 'cancelled') {
      if (link.due) { const due = { ...t.due }; delete due.time; t.due = due; }   // no longer an appointment
      else t.timeBlock = (t.timeBlock || []).filter((b) => !(b.start === link.start && b.end === link.end));
      t.gcal = t.gcal.filter((h) => h !== link);
      changed = true;
      continue;
    }
    if (!ev.start?.dateTime || !ev.end?.dateTime) continue;   // turned into an all-day event: no time to take
    const start = localIso(new Date(ev.start.dateTime)), end = localIso(new Date(ev.end.dateTime));
    if (start === link.start && end === link.end) continue;   // our own write coming back

    if (link.due) {
      // This event stands for the task's own time, so move the task rather than a session.
      t.due = { ...t.due, date: start.slice(0, 10), time: start.slice(11) };
      const length = hhmmToMin(end.slice(11)) - hhmmToMin(start.slice(11));
      if (length > 0) t.duration = length;
    } else {
      const block = (t.timeBlock || []).find((b) => b.start === link.start && b.end === link.end);
      if (!block) continue;   // changed here as well; the push reconciles it
      block.start = start; block.end = end;
    }
    link.start = start; link.end = end;
    changed = true;
  }
  if (changed) { noteChange(); persist(); toast('Updated from Google Calendar'); }
}

/* ---------------- busy time ---------------- */
let busyCache = null;

/** The calendars Taskbook may look at, refreshed occasionally so new ones appear. */
async function refreshCalendars() {
  if (Date.now() - (readMeta().calendarsAt || 0) < CALENDARS_TTL) return readMeta().calendars || [];
  const r = await api('/users/me/calendarList', { query: { minAccessRole: 'reader', maxResults: '250' } });
  const calendars = (r.items || [])
    .filter((c) => !c.deleted && c.id !== state.settings.gcalCalendarId)   // never count our own calendar
    .map((c) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: !!c.primary, shown: c.selected !== false }));
  patchMeta({ calendars, calendarsAt: Date.now() });
  return calendars;
}

/** Which calendars count: the user's pick, or whatever they have ticked in Google. */
function chosenCalendars(calendars) {
  const picked = state.settings.gcalCalendars;
  if (picked?.length) return calendars.filter((c) => picked.includes(c.id));
  return calendars.filter((c) => c.primary || c.shown);
}

async function refreshBusy() {
  if (!state.settings.gcalBusy || Date.now() - (readMeta().busyAt || 0) < BUSY_TTL) return;
  const calendars = await refreshCalendars();
  const items = chosenCalendars(calendars).slice(0, 50).map((c) => ({ id: c.id }));   // 50 is the API's ceiling
  if (!items.length) { patchMeta({ busy: [], busyAt: Date.now() }); busyCache = []; return; }
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(from); to.setDate(to.getDate() + BUSY_DAYS);
  const r = await api('/freeBusy', {
    method: 'POST',
    body: { timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone: TZ, items },
  });
  // Only the times come back — Google sends no titles, guests or locations for a free/busy query.
  const spans = [];
  for (const cal of Object.values(r.calendars || {})) for (const b of cal.busy || []) spans.push([b.start, b.end]);
  busyCache = spans.sort((a, b) => a[0].localeCompare(b[0]));
  patchMeta({ busy: busyCache, busyAt: Date.now(), events: undefined });
  emit();
}

/** Forget the cached read and fetch again — for when the choice of calendars changes. */
export function recheckEvents() {
  patchMeta({ busyAt: 0, calendarsAt: 0 });
  busyCache = null;
  syncGcal();
}

/** What the last read produced, for the line in Settings that says whether it worked. */
export function busyStatus() {
  const m = readMeta();
  return { count: (m.busy || []).length, checkedAt: m.busyAt || 0, days: BUSY_DAYS, calendars: m.calendars || [] };
}

/** Busy periods on `day` as [startMin, endMin] in local time — for the scheduler and the calendar view. */
export function busyOn(day) {
  if (!state.settings.gcalBusy || !readMeta().connected) return [];
  busyCache ||= readMeta().busy || [];
  const midnight = parseYmd(day).getTime(), out = [];
  for (const [s, e] of busyCache) {
    const a = Math.round((Date.parse(s) - midnight) / 60000), b = Math.round((Date.parse(e) - midnight) / 60000);
    if (b > 0 && a < 1440) out.push([Math.max(0, a), Math.min(1440, b)]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/* ---------------- scheduling ---------------- */
let timer = null, running = false, again = false, writing = false;
let pollStep = 0, pollTimer = null, sawChange = false;

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!readMeta().connected) return;
  pollTimer = setTimeout(() => {
    if (document.visibilityState === 'visible') syncGcal();
    else schedulePoll();                      // a hidden tab costs nothing; check again when it returns
  }, POLL_STEPS[pollStep]);
}

/** Back to checking often — something happened, or the user came back to the tab. */
function pollFast() {
  pollStep = 0;
  schedulePoll();
}

/** Anything that changed on either side resets the backoff. */
export const noteChange = () => { sawChange = true; };

function persist() {
  writing = true;
  try { save(); } finally { writing = false; }
  emit();
}

function schedule(ms = DELAY) {
  if (writing || !readMeta().connected) return;
  clearTimeout(timer);
  timer = setTimeout(syncGcal, ms);
}

export async function syncGcal() {
  clearTimeout(timer); timer = null;
  if (!readMeta().connected) return;
  if (running) { again = true; return; }
  // Let the account copy arrive first, so another device's event links are known before anything is created.
  if (!sync.ready || sync.status === 'syncing') { schedule(); return; }
  if (!await ensureToken()) { markExpired(); return; }
  if (readMeta().expiresAt - Date.now() < 5 * 60000) armRenewal();   // renew before anything fails
  running = true; again = false;
  setStatus('syncing');
  try {
    const cal = await ensureCalendar();
    await pullChanges(cal);    // their edits land before ours go out
    await pushChanges(cal);
    await refreshBusy();
    gcal.lastAt = Date.now();
    setStatus('idle');
  } catch (e) {
    if (e.expired) markExpired();
    else {
      if (gone(e)) calendarChecked = false;   // the calendar itself may have been deleted; re-check next pass
      setStatus('error', e.message || String(e));
    }
  } finally {
    running = false;
    // Quiet pass: wait longer before the next one. Busy pass: stay attentive.
    pollStep = sawChange ? 0 : Math.min(pollStep + 1, POLL_STEPS.length - 1);
    sawChange = false;
    schedulePoll();
    if (again) schedule();
  }
}

/**
 * Signing in with Google, with the calendar boxes ticked, yields a grant the Worker can keep —
 * so the calendar is connected without a second trip to Google.
 */
const fingerprint = (v) => {
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) { h ^= v.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
};

export async function adoptGoogleGrant(refreshToken) {
  const wanted = calendarWasRequested();   // true only just after a sign-in that asked for the calendar
  const meta = readMeta();
  // Supabase replays the session on every tab wake-up; the same grant must not be adopted twice.
  if (meta.adopted === fingerprint(refreshToken)) return;
  if (!wanted && meta.connected) return;
  const r = await serverCall('/api/gcal/adopt', { refresh_token: refreshToken });
  if (!r.available) {
    toast({
      'signed-out': 'Signed in with Google, but Taskbook had no session yet — press Connect in Settings → Calendar.',
      'offline': 'Signed in, but Taskbook could not reach its server — press Connect in Settings → Calendar when you are back online.',
      'unconfigured': 'Signed in, but this deployment has no Google sign-in configured on the server — press Connect in Settings → Calendar.',
      'no-server': `Signed in. This copy of Taskbook (${location.host}) has no calendar server, so the calendar was not connected — it works on the deployed site, or press Connect here.`,
    }[r.reason] || 'Signed in, but the calendar was not connected.', { ms: 14000 });
    return;
  }
  if (!r.ok) { toast(`Calendar not connected: ${r.data.error || 'Google refused the grant'}`, { ms: 12000 }); return; }
  patchMeta({ connected: true, server: true, adopted: fingerprint(refreshToken) });
  expiredToastShown = false;
  setStatus('idle');
  if (!meta.connected) toast('Google Calendar connected');
  pollFast();
  schedule(0);
}

export function startGcal() {
  onGoogleGrant(adoptGoogleGrant);
  // A Google sign-in that asked for the calendar but produced nothing should say so, not sit silent.
  if (calendarWasRequested({ keep: true })) {
    setTimeout(() => {
      if (!calendarWasRequested() || readMeta().connected) return;
      toast(sync.googleGrantMissing
        ? 'Signed in, but Google did not hand over calendar access — it only does that on a fresh approval. Remove Taskbook at myaccount.google.com/permissions, or press Connect in Settings → Calendar.'
        : 'Signed in, but the calendar was not connected. Press Connect in Settings → Calendar.', { ms: 15000 });
    }, 6000);
  }
  onSave(() => { pollFast(); schedule(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pollFast(); schedule(0); } });
  // Coming back from Google through the Worker.
  const landed = new URLSearchParams(location.search).get('gcal');
  if (landed) {
    history.replaceState(null, '', location.pathname);
    if (landed === 'connected') { patchMeta({ connected: true, server: true }); toast('Connected to Google Calendar'); }
    else toast(landed === 'denied' ? 'Google Calendar was not connected' : 'Connecting to Google Calendar failed');
  }
  if (!readMeta().connected) return;
  gcal.status = currentToken() ? 'idle' : 'expired';
  schedule(landed === 'connected' ? 0 : 3000);
  schedulePoll();
}
