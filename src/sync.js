/* ---------------------------------------------------------------
   sync.js — optional cloud copy in Supabase. One row per user holds
   the same blob localStorage does; this browser stays the working
   copy, so the app still runs offline and signed out.

   A trial is an anonymous Supabase account: Get started makes one, so
   a visitor plans their week before giving anything about themselves.
   It has a session (Assist's allowance and the Worker need one) but no
   cloud copy: its work stays in this browser until it is saved, by
   linking Google or an email to the same account, or failing that by
   signing in, when the usual first-sign-in rules bring the work along.
   --------------------------------------------------------------- */
import { count, flushMetrics } from './metrics.js';
import { el } from './util.js';
import { state, emit, save, onSave, persisted, applyPersisted, getTask, getProject } from './store.js';
import { modal, toast } from './ui/shell.js';
import { GOOGLE_CLIENT_ID, loadGoogle, nonce } from './google.js';

const SUPABASE_URL = 'https://vzgfjwswkotvvykwiqzd.supabase.co';
// Publishable key: meant for browsers. Row Level Security keeps each user to their own row.
const SUPABASE_KEY = 'sb_publishable_r8mBWguvrFsEh6usCwmopw_RXm-8ozU';
const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const META = 'taskbook.sync';          // { userId, dirty, cloudAt } — which account this browser mirrors
const TRIAL = 'taskbook.trial';        // the trial account's id while this browser has one, to tell a save from a switch
// Uploads wait for a pause: typing a title is one upload, not one per key. Short enough that a second device sees it soon.
const PUSH_DELAY = 1500;

/** status: 'off' | 'syncing' | 'synced' | 'error' */
export const sync = { user: null, status: 'off', lastSyncedAt: null, error: null, ready: false, googleGrantMissing: false, saved: null };   // ready: sign-in state is known and any first download has landed
/** Using Taskbook on an account with no details yet. sync.saved says how a trial ended: 'linked' (same account,
    now with Google or an email) or 'switched' (signed in to another account, which took the trial's work). */
export const isTrial = () => !!sync.user?.is_anonymous;

const listeners = new Set();
export const onSyncChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function setStatus(s) {
  sync.status = s;
  if (s !== 'error') sync.error = null;
  listeners.forEach((f) => f());
}
function fail(e) {
  const msg = e?.message || String(e);
  if (sync.status !== 'error') { toast(`Sync failed: ${msg}`); count('err_sync'); }
  sync.error = msg;
  sync.status = 'error';
  listeners.forEach((f) => f());
}

const readMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } };

/* The API key never leaves this browser, and layout state is per-device. */
const cloudData = () => {
  const { ui, ...d } = persisted();
  return { ...d, settings: { ...d.settings, apiKey: '', geminiKey: '' } };
};

/* ---------------- client ---------------- */
let connecting = null;
function connect() {
  connecting ||= import(SDK).then(({ createClient }) => {
    const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
    sb.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;
      if (!user) sync.ready = true;
      // Only meaningful on a real sign-in: the stored session keeps replaying these on every wake-up.
      if (event === 'SIGNED_IN' && session?.provider_refresh_token) {
        const grant = session.provider_refresh_token;
        setTimeout(() => grantListeners.forEach((f) => f(grant)), 0);
      } else if (event === 'SIGNED_IN' && session?.provider_token) {
        // Signed in through Google, but without the long-lived half: Google only sends that on a
        // genuinely fresh approval. Recorded so the calendar can say so instead of failing quietly.
        sync.googleGrantMissing = true;
      }
      if (user?.id === sync.user?.id) {
        if (!user) return;
        // the trial's account has just been given Google or an email: same account, now worth a cloud copy
        const saved = sync.user.is_anonymous && !user.is_anonymous;
        sync.user = user;
        if (saved) { noteSaved(user); setTimeout(() => reconcile(user), 0); }
        return;
      }
      sync.user = user;
      if (!user) { clearTimeout(pushTimer); pushTimer = null; sync.lastSyncedAt = null; setStatus('off'); return; }
      if (user.is_anonymous) { try { localStorage.setItem(TRIAL, user.id); } catch { /* private mode */ } } else noteSaved(user);
      setTimeout(() => reconcile(user), 0); // Supabase calls must not be awaited inside this callback
    });
    return sb;
  }).catch((e) => { connecting = null; throw e; });
  return connecting;
}

/* ---------------- push ---------------- */
let pushTimer = null, edits = 0, applying = false;

function queuePush() {
  if (applying) return;
  const meta = readMeta();
  if (!meta.userId) return;
  edits++;
  if (!meta.dirty) writeMeta({ ...meta, dirty: true });
  if (!sync.user) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, PUSH_DELAY);
}

/* TODO(sync-merge): this replaces the whole cloud copy. With two devices open, an upload from one that hasn't pulled
   the other's latest edit overwrites it. Planned fix: per-field clocks, a merge on pull, and an upload conditional on
   the row's updated_at. docs/known-gaps.md #1, docs/proposals/sync-merge.md. */
async function push() {
  clearTimeout(pushTimer); pushTimer = null;
  const user = sync.user; if (!user || user.is_anonymous) return;
  const at = edits;
  setStatus('syncing');
  try {
    const sb = await connect();
    const { data: row, error } = await sb.from('taskbooks')
      .upsert({ user_id: user.id, data: cloudData(), updated_at: new Date().toISOString() })
      .select('updated_at').single();
    if (error) throw error;
    if (sync.user?.id !== user.id) return;
    writeMeta({ userId: user.id, dirty: edits !== at, cloudAt: Date.parse(row.updated_at) });
    sync.lastSyncedAt = Date.now();
    setStatus('synced');
  } catch (e) { fail(e); }
}

/* ---------------- pull ---------------- */
function applyCloud(data) {
  const { apiKey } = state.settings;
  applying = true;
  try {
    applyPersisted(data);
    state.settings.apiKey = apiKey;
    if (state.ui.selectedTask && !getTask(state.ui.selectedTask)) state.ui.selectedTask = null;
    if (state.ui.view.type === 'project' && !getProject(state.ui.view.id)) state.ui.view = { type: 'today' };
    document.documentElement.dataset.theme = state.settings.theme || 'light';
    save();
  } finally { applying = false; }
  emit();
}

/** First sign-in on a browser that already has tasks: never overwrite either side silently. */
function chooseCopy(row) {
  return new Promise((resolve) => {
    let done = false;
    const pick = (v) => () => { done = true; m.close(); resolve(v); };
    const m = modal({
      title: 'Choose which taskbook to keep',
      body: el('p', { class: 'dialog-text' },
        `Your account already has ${(row.data?.tasks || []).length} tasks saved. This browser has ${state.tasks.length}. The copy you don't pick is replaced.`),
      footer: [
        el('button', { class: 'btn ghost', onClick: pick('local') }, 'Keep this browser’s'),
        el('button', { class: 'btn primary', onClick: pick('cloud') }, 'Load account copy'),
      ],
      onClose: () => { if (!done) resolve(null); },
    });
  });
}

let reconciling = false;
async function reconcile(user) {
  if (reconciling) return;
  // A trial keeps no cloud copy: nothing to fetch or compare, and nothing of theirs on our server until they save.
  if (user.is_anonymous) { sync.ready = true; setStatus('off'); return; }
  reconciling = true;
  setStatus('syncing');
  try {
    const sb = await connect();
    const { data: row, error } = await sb.from('taskbooks').select('data, updated_at').maybeSingle();
    if (error) throw error;
    if (sync.user?.id !== user.id) return;
    const meta = readMeta();
    const linked = meta.userId === user.id;

    // Nothing in the cloud yet, or this browser has edits the cloud never received.
    if (!row || (linked && meta.dirty)) return await push();

    const cloudAt = Date.parse(row.updated_at);
    // Only ask when this browser has work of its own: a new account's empty Inbox on a second device
    // just takes the account's copy, and offering to keep it instead would offer to wipe the account.
    const ownWork = state.tasks.length || state.projects.some((p) => !p.inbox) || state.labels.length || state.filters.length;
    if (!linked && ownWork) {
      const pick = await chooseCopy(row);
      if (pick === null) return await signOut();
      if (pick === 'local') return await push();
    }
    if (!linked || meta.cloudAt !== cloudAt) applyCloud(row.data);
    writeMeta({ userId: user.id, dirty: false, cloudAt });
    sync.lastSyncedAt = Date.now();
    setStatus('synced');
  } catch (e) { fail(e); }
  finally { reconciling = false; sync.ready = true; }
}

/* ---------------- public ---------------- */
/**
 * Google hands back a long-lived calendar grant exactly once, in the session that follows consent.
 * gcal.js listens here and passes it to the Worker, so signing in can connect the calendar too.
 */
const grantListeners = new Set();
export const onGoogleGrant = (fn) => { grantListeners.add(fn); return () => grantListeners.delete(fn); };

/**
 * Google's own button, rendered here on our domain: the account chooser then says "taskbook.me"
 * rather than the Supabase project host, and Supabase never appears in the flow. Supabase turns
 * the identity token into a session; the nonce pairing is what proves the two halves belong together.
 */
export async function renderGoogleButton(container, { onSignedIn, dark = false } = {}) {
  const accounts = await loadGoogle();
  const sb = await connect();
  const { raw, hashed } = await nonce();
  accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: hashed,
    use_fedcm_for_prompt: true,
    callback: async (res) => {
      try {
        const creds = { provider: 'google', token: res.credential, nonce: raw };
        // A trial is saved by giving its own account this Google identity, so nothing changes hands. That fails when
        // linking is off in Supabase or this Google account already has Taskbook; signing in to it then brings the
        // trial's work along (reconcile asks which copy to keep if the account has work of its own).
        if (isTrial() && !(await sb.auth.linkIdentity(creds)).error) { onSignedIn?.(); return; }
        const { error } = await sb.auth.signInWithIdToken(creds);
        if (error) throw error;
        onSignedIn?.();
      } catch (e) {
        toast(`Google sign-in failed: ${e.message || e}`, { ms: 12000 });
      }
    },
  });
  // Google renders this itself and only accepts its own themes; match the app's rather than
  // leaving a white slab on a dark page.
  accounts.id.renderButton(container, {
    theme: dark ? 'filled_black' : 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    logo_alignment: 'left',
    width: 320,
  });
}

/** The older redirect flow, kept for browsers where the button cannot run. */
export async function signInWithGoogle({ scopes = '' } = {}) {
  try { sessionStorage.setItem('taskbook.gcalwant', scopes ? '1' : '0'); } catch { /* private mode */ }
  const sb = await connect();
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: location.origin + location.pathname,
      // remembered across the redirect so the calendar can report back either way
      // access_type/prompt are what make Google return the long-lived half at all
      ...(scopes ? { scopes, queryParams: { access_type: 'offline', prompt: 'consent' } } : {}),
    },
  });
  if (error) throw error;
}

/** Whether the sign-in now returning asked for the calendar as well. Reading it clears it. */
export function calendarWasRequested({ keep = false } = {}) {
  try {
    const want = sessionStorage.getItem('taskbook.gcalwant') === '1';
    if (want && !keep) sessionStorage.removeItem('taskbook.gcalwant');
    return want;
  } catch { return false; }
}

/** Start a trial: an account with no details, so a visitor can plan before signing up. Fails if Supabase has
    anonymous sign-ins off, or this address has made too many lately; the caller shows the sign-in screen instead. */
export async function startTrial() {
  const sb = await connect();
  const { error } = await sb.auth.signInAnonymously();
  if (error) throw error;
}

/** Save a trial with an email: Supabase sends a link that, opened in this browser, adds the address to the same
    account. An address that already has Taskbook gets an ordinary sign-in link instead. Says which it sent. */
export async function saveWithEmail(email) {
  const sb = await connect();
  const { error } = await sb.auth.updateUser({ email }, { emailRedirectTo: location.origin + '/app' });
  if (!error) return 'saved';
  if (error.code === 'email_exists' || /already (been )?registered|already exists/i.test(error.message || '')) { await signIn(email); return 'existing'; }
  throw error;
}

/* How a trial ended, worked out once, the first time a real account is seen after one. */
function noteSaved(user) {
  let was = null;
  try { was = localStorage.getItem(TRIAL); localStorage.removeItem(TRIAL); } catch { /* private mode */ }
  if (was) sync.saved = was === user.id ? 'linked' : 'switched';
}

export async function signIn(email) {
  const sb = await connect();
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
}

/** The current Supabase session token, for calls to our own Worker. Null when signed out. */
export async function supabaseToken() {
  if (!sync.user) return null;
  try {
    const sb = await connect();
    const { data } = await sb.auth.getSession();
    return data.session?.access_token || null;
  } catch { return null; }
}

export async function signOut() {
  count('signout');
  await flushMetrics();
  if (pushTimer) await push();
  const sb = await connect();
  writeMeta({});
  await sb.auth.signOut({ scope: 'local' });
}

/* Only fetch the SDK for people who have signed in, or are arriving from a sign-in link. */
export const hasStoredSession = () => { try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { return false; } };

export function startSync() {
  onSave(queuePush);
  document.addEventListener('visibilitychange', () => {
    if (!sync.user) return;
    if (document.hidden) { if (pushTimer) push(); }
    else if (!pushTimer) reconcile(sync.user);   // pick up edits made on another device
  });
  window.addEventListener('online', () => { if (sync.user && readMeta().dirty) push(); });
  if (hasStoredSession() || /[#&?](access_token|code|error_description)=/.test(location.href)) {
    connect().catch((e) => { sync.ready = true; console.warn('sync unavailable', e); });
  } else {
    sync.ready = true;
  }
}
