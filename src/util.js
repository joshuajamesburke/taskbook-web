/* ---------------------------------------------------------------
   util.js — DOM, dates, ids, icons
   --------------------------------------------------------------- */

export const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

/* ---------- DOM ---------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') {
      // Object.assign ignores custom properties ("--days"), so route those through setProperty
      for (const [prop, val] of Object.entries(v)) {
        if (prop.startsWith('--')) n.style.setProperty(prop, val);
        else n.style[prop] = val;
      }
    }
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in n && k !== 'list' && k !== 'form') n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat(9)) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return n;
}
/** Marks a field whose focus, caret and unsaved text survive a redraw (main.js carries them across). */
export function keep(node, key) { node.dataset.keep = key; node._initial = node.value; return node; }
export const frag = (...kids) => { const f = document.createDocumentFragment(); f.append(...kids.flat(9).filter(Boolean)); return f; };
export const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); return n; };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- dates (local-time, YYYY-MM-DD keys) ---------- */
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => ymd(new Date());
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const dayDiff = (a, b) => Math.round((parseYmd(a) - parseYmd(b)) / 864e5);
export const startOfWeek = (s, weekStart = 1) => { const d = parseYmd(s); const shift = (d.getDay() - weekStart + 7) % 7; d.setDate(d.getDate() - shift); return ymd(d); };
export const isWeekend = (s) => [0, 6].includes(parseYmd(s).getDay());
export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DOW_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(s, { withYear = 'auto', weekday = true } = {}) {
  if (!s) return '';
  const t = today(), diff = dayDiff(s, t), d = parseYmd(s);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7 && weekday) return DOW_FULL[d.getDay()];
  const yr = withYear === true || (withYear === 'auto' && d.getFullYear() !== new Date().getFullYear());
  return `${MON[d.getMonth()]} ${d.getDate()}${yr ? ' ' + d.getFullYear() : ''}`;
}
// How near a date is, as a colour (tokens.css --date-*), the way Todoist colours its dates: red once it has passed,
// green today, orange tomorrow, purple for the days fmtDate names by weekday, and no colour further out.
export function dateTone(s) {
  if (!s) return null;
  const diff = dayDiff(s, today());
  return diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff < 7 ? 'week' : null;
}
export function fmtTime(hhmm) {
  if (!hhmm) return '';
  let [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return m ? `${h}:${pad(m)} ${ap}` : `${h} ${ap}`;
}
export const minToHhmm = (min) => `${pad(Math.floor(((min % 1440) + 1440) % 1440 / 60))}:${pad(min % 60)}`;
export const hhmmToMin = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
export function fmtDur(min) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
export function relTime(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(ymd(new Date(ts)), { weekday: false });
}

/* ---------- misc ---------- */
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const uniq = (a) => [...new Set(a)];
export const groupBy = (arr, fn) => arr.reduce((m, x) => { const k = fn(x); (m[k] ||= []).push(x); return m; }, {});
export const sortBy = (arr, ...fns) => [...arr].sort((a, b) => { for (const f of fns) { const x = f(a), y = f(b); if (x < y) return -1; if (x > y) return 1; } return 0; });
export const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
export const initials = (s) => s.split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
export function fuzzy(needle, hay) {
  needle = needle.toLowerCase(); hay = hay.toLowerCase();
  if (!needle) return 1;
  if (hay.includes(needle)) return 2 - hay.indexOf(needle) / (hay.length + 1);
  let i = 0, score = 0;
  for (const ch of hay) { if (ch === needle[i]) { i++; score += 1; } if (i === needle.length) break; }
  return i === needle.length ? score / hay.length : 0;
}

/* Project and label colours resolve to theme-aware variables from tokens.css,
   so a colour someone picked stays legible on paper and on night paper. */
export const COLORS = {
  tomato: 'var(--c-tomato)', orange: 'var(--c-orange)', amber: 'var(--c-amber)', lime: 'var(--c-lime)',
  green: 'var(--c-green)', teal: 'var(--c-teal)', sky: 'var(--c-sky)', blue: 'var(--c-blue)',
  indigo: 'var(--c-indigo)', violet: 'var(--c-violet)', pink: 'var(--c-pink)', rose: 'var(--c-rose)',
  mocha: 'var(--c-mocha)', charcoal: 'var(--c-charcoal)',
};
export const colorOf = (name) => COLORS[name] || name || COLORS.charcoal;
export const PRIO = { 1: { c: 'var(--p1)', n: 'Priority 1' }, 2: { c: 'var(--p2)', n: 'Priority 2' }, 3: { c: 'var(--p3)', n: 'Priority 3' }, 4: { c: 'var(--p4)', n: 'Priority 4' } };

/* ---------- icons (feather-ish, 24 grid) ---------- */
const P = {
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  calendarDays: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01',
  layers: 'm12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5',
  hash: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
  tag: 'M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01',
  filter: 'M22 3H2l8 9.46V19l4 2v-8.54L22 3z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  plus: 'M12 5v14M5 12h14',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  chevronRight: 'm9 18 6-6-6-6',
  chevronDown: 'm6 9 6 6 6-6',
  chevronLeft: 'm15 18-6-6 6-6',
  more: 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  flag: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  repeat: 'm17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6',
  edit: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z',
  copy: 'M20 9H11a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  brain: 'M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24A2.5 2.5 0 0 1 9.5 2zM14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24A2.5 2.5 0 0 0 14.5 2z',
  split: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
  alert: 'M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  zap: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
  target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  trending: 'm23 6-9.5 9.5-5-5L1 18M17 6h6v6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  star: 'm12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
  archive: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
  grip: 'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  board: 'M3 3h7v18H3zM14 3h7v10h-7z',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42',
  moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  menu: 'M3 12h18M3 6h18M3 18h18',
  panelLeft: 'M3 3h18v18H3zM9 3v18',
  undo: 'M3 7v6h6M3.51 13a9 9 0 1 0 2.13-9.36L3 7',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0',
  play: 'M5 3l14 9-14 9V3z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6',
  book: 'M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z',
  incoming: 'M22 13h-6l-2 3h-4l-2-3H2M2 13v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5M12 3v9M8 8l4 4 4-4',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  award: 'M12 15a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM8.21 13.89 7 23l5-3 5 3-1.21-9.12',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  eye: 'M2 12s3.64-7 10-7 10 7 10 7-3.64 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15',
  history: 'M3 3v5h5M3.05 13A9 9 0 1 0 6 5.3L3 8M12 7v5l4 2',
  gitBranch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  coffee: 'M18 8h1a4 4 0 0 1 0 8h-1M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4zM6 1v3M10 1v3M14 1v3',
  compass: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm4.24-14.24-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z',
  scale: 'm3 6 3 1m0 0-3 9a5 5 0 0 0 6 0l-3-9zm0 0 6-2m6 2 3-1m-3 1-3 9a5 5 0 0 0 6 0l-3-9zm0 0-6-2m0-2v2m0 16V6m-6 14h12',
  breakdown: 'M4 6h16M8 12h12M12 18h8',
  paperclip: 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.8 7',
  arrowRight: 'M4 12h14M14 7l5 5-5 5',
  upcoming: 'M4 7h16M4 12h10M4 17h6',
  dailyBrief: 'M3.5 3.5h17v17h-17zM15 3.5v17',
  pen: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  thumbUp: 'M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88z',
  thumbDown: 'M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88z',
};
/* Glyphs with filled layers. The Assist mark is a ring with one filled
   quadrant — "part of this was done for you" — used wherever the app acts
   on the user's behalf, in place of sparkles. */
const LAYERED = {
  assist: [['M12 3.75a8.25 8.25 0 1 0 0 16.5a8.25 8.25 0 1 0 0-16.5z', false], ['M12 12V3.75A8.25 8.25 0 0 1 20.25 12z', true]],
  stop: [['M7.5 7.5h9v9h-9z', true]],
};
export function icon(name, cls = '') {
  const layers = LAYERED[name] || (P[name] ? [[P[name], false]] : null);
  if (!layers) return el('span');
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none');
  svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
  svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  if (cls) svg.setAttribute('class', cls);
  for (const [d, filled] of layers) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    if (filled) p.setAttribute('fill', 'currentColor');
    svg.append(p);
  }
  return svg;
}
/** The Taskbook mark: lime tile, check, and the line-and-dot that the
    assistant's replies reuse. Lime in both themes, as the handoff specifies. */
/* The Taskbook mark: two ruled lines, like a notebook page, broken by a cut-out
   where the check lands — a task line being completed. Drawn on a 24-unit grid;
   below 24px it switches to its own 16-unit "small cut" (heavier bars and check)
   so nothing blurs. Two colours only, and the cut-out always takes the tile's:
   colours come from tokens.css, so paper gets ink-on-lime-bars and night paper
   the reverse. Keep the geometry exactly as specified — it is the logo. */
export function logoMark(size = 24) {
  const n = el('span', { class: 'mark' });
  const small = size < 24;
  n.innerHTML = small
    ? `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">`
      + '<rect class="lg-tile" width="16" height="16" rx="3.5"/>'
      + '<rect class="lg-ink" y="4" width="16" height="3"/><rect class="lg-ink" y="9" width="16" height="3"/>'
      + '<circle class="lg-tile" cx="9.5" cy="8" r="5.5"/>'
      + '<path class="lg-check" d="M7 8.3l1.7 1.7 3.2-3.3" stroke-width="1.6"/></svg>'
    : `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">`
      + '<rect class="lg-tile" width="24" height="24" rx="5"/>'
      + '<rect class="lg-ink" y="7" width="24" height="4"/><rect class="lg-ink" y="13" width="24" height="4"/>'
      + '<circle class="lg-tile" cx="14" cy="12" r="8"/>'
      + '<path class="lg-check" d="M9.5 12l3 3L18 9.5" stroke-width="2"/></svg>';
  return n;
}

export const hasIcon = (n) => !!(P[n] || LAYERED[n]);
