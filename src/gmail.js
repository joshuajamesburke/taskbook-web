/* ---------------------------------------------------------------
   gmail.js — tasks found in the user's email, offered in Incoming.

   The Worker holds the Gmail permission (gmail.readonly, its own grant,
   separate from Calendar), as it does Calendar's, and hands the browser
   short-lived access tokens; the browser reads Gmail directly. A scan
   reads the primary inbox from the last few days, skips what it has
   seen before (state.incoming.seen, synced), and sends only the new
   emails to the model, which picks out the real to-dos. Those wait in
   Incoming for a yes; an email can never change anything by itself.
   No new email means no model call, so an idle scan costs nothing.
   --------------------------------------------------------------- */
import { count } from './metrics.js';
import { state, save, emit } from './store.js';
import { supabaseToken, sync } from './sync.js';
import { addIncoming, dropIncoming } from './incoming.js';
import { findTasksInEmails, llmReady } from './ai/engine.js';
import { toast } from './ui/shell.js';

const META = 'taskbook.gmail';     // { connected, lastScan } — this browser only
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
// Three days of the primary tab, not sent by them and not chat: what a person would still act on. Promotions, social
// and updates are mostly not to-dos, and older mail has had its chance (a scan runs every 6 hours).
const QUERY = 'newer_than:3d category:primary -from:me -in:chats';
const PER_SCAN = 15;               // emails sent to the model at most, newest first
const EVERY = 6 * 3600e3;          // automatic scans; each one with new email is one model call
const MAX_SEEN = 1000;             // ids already read; far more than 3 days of mail, and small in the synced blob

/** status: 'off' | 'idle' | 'scanning' | 'error' */
export const gmail = { status: 'off', lastScan: null, error: null };

const listeners = new Set();
export const onGmailChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function setStatus(s, error = null) {
  gmail.status = s; gmail.error = error;
  listeners.forEach((f) => f());
}

const readMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } };

async function serverCall(path) {
  const jwt = await supabaseToken();
  if (!jwt) throw new Error('sign in to Taskbook first');
  let res;
  try { res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } }); }
  catch { throw new Error('you seem to be offline'); }
  if (res.status === 501 || !res.headers.get('content-type')?.includes('json')) throw new Error('Gmail needs Taskbook’s server, which this copy doesn’t have');
  return { status: res.status, ok: res.ok, data: await res.json().catch(() => ({})) };
}

/* ---------------- connecting ---------------- */
export async function connectGmail() {
  const r = await serverCall('/api/gmail/start');
  if (!r.ok || !r.data.url) throw new Error(r.data.error || 'couldn’t start the Google sign-in');
  location.href = r.data.url;                     // Google, then back to /app?gmail=…
}

export async function disconnectGmail() {
  try { await serverCall('/api/gmail/disconnect'); } catch { /* forgotten locally either way */ }
  writeMeta({});
  token = null;
  dropIncoming('gmail');
  setStatus('off');
}

/* ---------------- reading ---------------- */
let token = null;                 // { value, until }
async function accessToken() {
  if (token && token.until > Date.now() + 60e3) return token.value;
  const r = await serverCall('/api/gmail/token');
  if (r.status === 404) { writeMeta({}); setStatus('off'); throw new Error('Gmail isn’t connected'); }
  if (!r.ok) throw new Error(r.data.error || 'couldn’t reach Gmail');
  token = { value: r.data.access_token, until: Date.now() + (r.data.expires_in || 3000) * 1000 };
  return token.value;
}

async function api(path) {
  const res = await fetch(`${API}/${path}`, { headers: { authorization: `Bearer ${await accessToken()}` } });
  if (res.status === 401) { token = null; throw new Error('Gmail turned the request down; try reconnecting'); }
  if (!res.ok) throw new Error(`Gmail answered ${res.status}`);
  return res.json();
}

const header = (msg, name) => (msg.payload?.headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
function decode(b64) {
  try { return new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))); }
  catch { return ''; }
}
/** The plain-text body, or the HTML one with its tags taken off, cut to what is worth reading. */
function bodyOf(part) {
  const all = [];
  const walk = (p) => { if (!p) return; all.push(p); (p.parts || []).forEach(walk); };
  walk(part);
  const plain = all.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return decode(plain.body.data);
  const html = all.find((p) => p.mimeType === 'text/html' && p.body?.data);
  return html ? decode(html.body.data).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ') : '';
}

/** One scan: new primary-inbox email from the last few days, read for to-dos. Returns how many were found. */
export async function scanGmail({ manual = false } = {}) {
  if (!readMeta().connected || !sync.user) return 0;
  if (!llmReady()) { setStatus('error', 'reading email needs Assist’s AI, which isn’t available right now'); return 0; }
  setStatus('scanning');
  try {
    const list = await api(`messages?q=${encodeURIComponent(QUERY)}&maxResults=40`);
    const seen = new Set(state.incoming.seen);
    const ids = (list.messages || []).map((m) => m.id).filter((id) => !seen.has(id)).slice(0, PER_SCAN);
    let found = 0;
    if (ids.length) {
      const msgs = await Promise.all(ids.map((id) => api(`messages/${id}?format=full`)));
      const emails = msgs.map((m) => ({
        id: m.id, thread: m.threadId,
        from: header(m, 'From').replace(/\s*<[^>]+>/, '').slice(0, 80) || 'Unknown sender',
        subject: header(m, 'Subject').slice(0, 200) || '(no subject)',
        date: header(m, 'Date').slice(0, 40),
        text: (bodyOf(m.payload) || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 1500),
      }));
      const tasks = await findTasksInEmails(emails);
      found = addIncoming(tasks.map((t) => {
        const m = emails[t.email];
        return {
          source: 'gmail', key: `gmail:${m.id}:${t.title.toLowerCase().slice(0, 60)}`, title: t.title, due: t.due, time: t.time,
          duration: t.duration, why: t.why, from: m.from, subject: m.subject, link: `https://mail.google.com/mail/u/0/#all/${m.thread}`,
        };
      }));
      // everything read is marked seen, to-dos or not, so the next scan only reads what's new
      state.incoming.seen = [...ids, ...state.incoming.seen].slice(0, MAX_SEEN);
      save(); emit();
    }
    writeMeta({ ...readMeta(), lastScan: Date.now() });
    gmail.lastScan = Date.now();
    setStatus('idle');
    if (found && !manual) toast(`Email: ${found} possible task${found > 1 ? 's' : ''} in Incoming`);
    return found;
  } catch (e) {
    setStatus('error', e.message || String(e));
    throw e;
  }
}

export function startGmail() {
  // back from Google's consent screen
  const landed = new URLSearchParams(location.search).get('gmail');
  if (landed) {
    history.replaceState(null, '', location.pathname);
    count(landed === 'connected' ? 'conn_gmail' : 'conn_gmail_fail');
    if (landed === 'connected') { writeMeta({ ...readMeta(), connected: true }); toast('Gmail connected. Taskbook will look through new email for things to do.'); }
    else toast(landed === 'denied' ? 'Gmail wasn’t connected' : 'Connecting Gmail failed');
  }
  const m = readMeta();
  if (!m.connected) return;
  gmail.lastScan = m.lastScan || null;
  setStatus('idle');
  const run = () => { if (!document.hidden && Date.now() - (readMeta().lastScan || 0) > EVERY) scanGmail().catch(() => {}); };
  const wait = setInterval(() => { if (sync.ready) { clearInterval(wait); run(); } }, 500);
  setInterval(run, 15 * 60 * 1000);
  document.addEventListener('visibilitychange', run);
}

export const gmailConnected = () => !!readMeta().connected;
