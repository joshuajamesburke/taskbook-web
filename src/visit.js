/* ---------------------------------------------------------------
   visit.js — the way in, counted: how many browsers reach the landing
   page, how far down it they get, which button they press, and how
   many go on to sign up.

   A browser gets a random id the first time it is counted, kept in its
   own storage and never sent with an account: signing up is counted
   against the visit, after which this browser is a member and its
   visits are no longer the funnel. A trial (an account with no details
   yet, sync.js) is still a visitor: starting one, planning in it and
   saving it are counted here, and only saving makes a member. Browsers that ask not to be tracked
   (Global Privacy Control, Do Not Track), bots, and the privacy page's
   "Stop counting this browser" are left out. Numbers only, on a closed
   list in the Worker, as with metrics.js. This never touches the store,
   so the landing page can load it.
   --------------------------------------------------------------- */
const KEY = 'taskbook.visit';       // { id, day, source, ref, trial }: made on the first visit that is counted
const MEMBER = 'taskbook.member';   // this browser has been signed in
const OFF = 'taskbook.nocount';     // the privacy page's switch
const SEND_MS = 2000;               // visitors to a landing page leave quickly: send soon, and again on the way out

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch { return false; } };
const utcDay = () => new Date().toISOString().slice(0, 10);

const isBot = () => navigator.webdriver || /bot|crawl|spider|slurp|headless|lighthouse|preview|prerender/i.test(navigator.userAgent);
/** The browser itself says not to track it. Then the privacy page's switch can't turn counting back on. */
export const askedNotToTrack = () => navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
export const visitsCounted = () => !isBot() && !askedNotToTrack() && get(OFF) !== '1';
export const isMember = () => get(MEMBER) === '1';
export const setVisitsCounted = (on) => put(OFF, on ? null : '1');

/** Phone, tablet or computer, and which browser. The account snapshot in main.js uses it too. */
export function deviceInfo() {
  const ua = navigator.userAgent;
  return {
    device: matchMedia('(max-width:600px)').matches ? 'phone' : matchMedia('(pointer:coarse)').matches ? 'tablet' : 'computer',
    browser: /Edg\//.test(ua) ? 'edge' : /Firefox\//.test(ua) ? 'firefox' : /Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other',
  };
}

/* Where the first visit came from, as a kind of place rather than an address. School sites come before search,
   because classroom.google.com is Google too. */
function sourceOf(referrer) {
  let host = '';
  try { host = new URL(referrer).hostname.replace(/^www\./, ''); } catch { return 'direct'; }
  if (!host || host === location.hostname) return 'direct';
  if (/instructure\.com$|canvas|classroom\.google|schoology|blackboard|moodle|brightspace|d2l|\.edu$|\.ac\.[a-z]{2}$/.test(host)) return 'school';
  if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|baidu|yandex|startpage)\./.test(host)) return 'search';
  if (/(^|\.)(instagram|facebook|fb|tiktok|twitter|reddit|linkedin|youtube|threads|snapchat|pinterest|discord|whatsapp|telegram)\.[a-z.]+$|^(t\.co|x\.com|lnkd\.in)$/.test(host)) return 'social';
  return 'link';
}
/** A tag the owner put on a link they shared (?ref=class or ?utm_source=reddit), so each link can be compared. */
function refOf(search) {
  const q = new URLSearchParams(search);
  const v = String(q.get('ref') || q.get('utm_source') || '').toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,23}$/.test(v) ? v : null;
}

function record() {
  let r = null;
  try { r = JSON.parse(get(KEY)); } catch { /* unreadable: start again */ }
  if (!r?.id) {
    r = { id: crypto.randomUUID(), day: utcDay(), source: sourceOf(document.referrer), ref: refOf(location.search) };
    if (!put(KEY, JSON.stringify(r))) return null;    // no storage: nothing stable to count against
  }
  return r;
}

let pending = {}, timer = 0;

/** Note that something happened on the way in. A member's browser isn't counted unless this is its sign-up. */
export function visitCount(name, n = 1, { signingIn = false } = {}) {
  if (!visitsCounted() || (isMember() && !signingIn)) return;
  pending[name] = (pending[name] || 0) + n;
  if (!timer) timer = setTimeout(() => sendVisits(), SEND_MS);
}

export function sendVisits(leaving = false) {
  clearTimeout(timer); timer = 0;
  if (!Object.keys(pending).length) return;
  const r = record();
  const counts = pending;
  pending = {};
  if (!r) return;
  const body = JSON.stringify({ vid: r.id, counts, snapshot: { ...deviceInfo(), source: r.source, ...(r.ref ? { ref: r.ref } : {}) } });
  // a beacon survives the page going away; a link being followed is the moment most of these are sent
  if (leaving && navigator.sendBeacon?.('/api/visit', new Blob([body], { type: 'application/json' }))) return;
  fetch('/api/visit', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json' }, body }).catch(() => {});
}
addEventListener('pagehide', () => sendVisits(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) sendVisits(true); });

/** The bottom of the funnel, once per browser: the first time it is signed in. An existing account signing in on a
    browser that was never counted as a visitor (everyone already signed in when this began) is no visit at all.
    A trial counts once as started and leaves the browser a visitor. `saved` is how a trial ended (sync.saved): a
    trial linked to Google or an email is a sign-up even though its account is older than the half hour that
    otherwise tells a new account from an old one. */
export function noteSignedIn({ fresh, provider, trial = false, saved = null }) {
  if (isMember()) return;
  if (trial) {
    const r = record();
    if (r && !r.trial) { put(KEY, JSON.stringify({ ...r, trial: true })); visitCount('trial_start'); sendVisits(); }
    return;
  }
  if (saved === 'linked') fresh = true;
  if (!fresh && !get(KEY)) { put(MEMBER, '1'); return; }
  if (fresh) {
    if (saved) visitCount('trial_saved', 1, { signingIn: true });
    const r = record();
    const days = r ? Math.round((Date.parse(utcDay()) - Date.parse(r.day)) / 864e5) : 0;
    visitCount('signup', 1, { signingIn: true });
    visitCount(provider === 'google' ? 'signup_google' : 'signup_email', 1, { signingIn: true });
    visitCount(days <= 0 ? 'signup_day0' : days <= 7 ? 'signup_week' : 'signup_later', 1, { signingIn: true });
  } else visitCount('signin_returning', 1, { signingIn: true });
  put(MEMBER, '1');
  sendVisits();
}
