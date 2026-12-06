/* ---------------------------------------------------------------
   nlp.js — natural-language quick-add parser.
   "Draft Q3 report #Marketing /Planning @writing p1 tomorrow at 2pm
    for 90m every other friday {sep 30}"
   --------------------------------------------------------------- */
import { ymd, parseYmd, addDays, today, fmtDate, fmtTime, MON, pad } from './util.js';
import { parseRecurrence } from './recur.js';
import { state, getLabel } from './store.js';

const DOW_MAP = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };

/* --------------------------- date phrases --------------------------- */
/* The date for a year, a month (0-based) and a day, or null when there is no such day. Built with new Date alone,
   "feb 30" rolled over to March 2nd, "13/45" to 2029, and "2026-13-01" was kept as typed, a date that doesn't exist;
   now those words simply aren't a date, and stay in the title. */
const realDay = (y, mi, d) => {
  const x = new Date(y, mi, d);
  return x.getFullYear() === y && x.getMonth() === mi && x.getDate() === d ? ymd(x) : null;
};

export function parseDatePhrase(raw, base = today()) {
  const s = raw.toLowerCase().trim().replace(/^(on|by|due)\s+/, '');
  if (!s) return null;

  if (/^(today|tod|tdy)$/.test(s)) return { date: base };
  if (/^(tomorrow|tmr|tmrw|tom)$/.test(s)) return { date: addDays(base, 1) };
  if (/^(yesterday|yest)$/.test(s)) return { date: addDays(base, -1) };
  if (/^(eod|end of day|tonight)$/.test(s)) return { date: base, time: '20:00' };
  if (/^(eow|end of week)$/.test(s)) { const d = parseYmd(base); return { date: addDays(base, (5 - d.getDay() + 7) % 7 || 7) }; }
  if (/^(eom|end of month)$/.test(s)) { const d = parseYmd(base); return { date: ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)) }; }
  if (/^next week$/.test(s)) { const d = parseYmd(base); return { date: addDays(base, (1 - d.getDay() + 7) % 7 || 7) }; }
  if (/^next month$/.test(s)) { const d = parseYmd(base); return { date: ymd(new Date(d.getFullYear(), d.getMonth() + 1, d.getDate())) }; }
  if (/^next year$/.test(s)) { const d = parseYmd(base); return { date: ymd(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate())) }; }
  if (/^(this )?weekend$/.test(s)) { const d = parseYmd(base); return { date: addDays(base, (6 - d.getDay() + 7) % 7 || 7) }; }

  // in N days/weeks/months
  let m = s.match(/^in\s+(a|an|\d+)\s*(day|week|month|year)s?$/);
  if (m) {
    const n = m[1] === 'a' || m[1] === 'an' ? 1 : parseInt(m[1], 10);
    const d = parseYmd(base);
    if (m[2] === 'day') return { date: addDays(base, n) };
    if (m[2] === 'week') return { date: addDays(base, n * 7) };
    if (m[2] === 'month') return { date: ymd(new Date(d.getFullYear(), d.getMonth() + n, d.getDate())) };
    return { date: ymd(new Date(d.getFullYear() + n, d.getMonth(), d.getDate())) };
  }
  // N days from now
  m = s.match(/^(\d+)\s*(day|week)s?\s+from\s+(now|today)$/);
  if (m) return { date: addDays(base, parseInt(m[1], 10) * (m[2] === 'week' ? 7 : 1)) };

  // (next) <weekday>
  m = s.match(/^(next\s+|this\s+|coming\s+)?([a-z]{3,9})$/);
  if (m && DOW_MAP[m[2]] !== undefined) {
    const target = DOW_MAP[m[2]], d = parseYmd(base);
    let delta = (target - d.getDay() + 7) % 7;
    if (delta === 0) delta = 7;
    if (m[1]?.trim() === 'next' && delta < 7) delta += 7;
    return { date: addDays(base, delta) };
  }
  // Jan 5 / 5 Jan / January 5th (optional year)
  m = s.match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/);
  if (!m) { const r = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\.?(?:,?\s+(\d{4}))?$/); if (r) m = [r[0], r[2], r[1], r[3]]; }
  if (m) {
    const mi = MON.findIndex((x) => m[1].startsWith(x.toLowerCase()));
    if (mi >= 0) {
      const day = parseInt(m[2], 10), yr = m[3] ? parseInt(m[3], 10) : parseYmd(base).getFullYear();
      let cand = realDay(yr, mi, day);
      if (!m[3] && (!cand || cand < base)) cand = realDay(yr + 1, mi, day);
      if (cand) return { date: cand };
    }
  }
  // 12/25 or 25/12 (day-first if >12) or 2026-01-05
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) { const cand = realDay(+m[1], +m[2] - 1, +m[3]); return cand ? { date: cand } : null; }
  m = s.match(/^(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?$/);
  if (m) {
    let a = +m[1], b = +m[2];
    let mo = a, dd = b;
    if (a > 12) { mo = b; dd = a; }
    let yr = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : parseYmd(base).getFullYear();
    let cand = realDay(yr, mo - 1, dd);
    if (!m[3] && (!cand || cand < base)) cand = realDay(yr + 1, mo - 1, dd);
    return cand ? { date: cand } : null;
  }
  return null;
}

export function parseTimePhrase(raw) {
  const s = raw.toLowerCase().trim().replace(/^(at|@)\s*/, '');
  let m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (m) { let h = +m[1] % 12; if (m[3] === 'pm') h += 12; return `${pad(h)}:${pad(+(m[2] || 0))}`; }
  m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m && +m[1] < 24) return `${pad(+m[1])}:${pad(+m[2])}`;
  if (/^noon$/.test(s)) return '12:00';
  if (/^midnight$/.test(s)) return '00:00';
  return null;
}

/* --------------------------- main parser --------------------------- */
const DATE_WORDS = [
  'today', 'tod', 'tomorrow', 'tmr', 'tmrw', 'yesterday', 'tonight', 'eod', 'eow', 'eom',
  'next week', 'next month', 'next year', 'this weekend', 'weekend', 'end of month', 'end of week',
  ...Object.keys(DOW_MAP), ...Object.keys(DOW_MAP).map((d) => 'next ' + d), ...Object.keys(DOW_MAP).map((d) => 'this ' + d),
];

/**
 * @returns {{content,projectId,sectionId,labels,priority,due,duration,deadline,energy,tokens}}
 */
/** A parsed due that has a time but no day ("call mum 3pm") on `day`. The parser leaves the day out, so each place that
    makes a task says which day it means; without this the task was saved with a time and no date and left Today. */
export const onADay = (due, day = today()) => (due && !due.date ? { ...due, date: day } : due);

export function parseQuickAdd(input, opts = {}) {
  let text = String(input || '');
  const tokens = [];
  const out = {
    content: '', description: '', projectId: opts.projectId || null, sectionId: opts.sectionId || null,
    labels: [], priority: 4, due: null, duration: null, deadline: null, energy: null,
  };
  const eat = (re, fn) => {
    text = text.replace(re, (...args) => {
      const matched = args[0];
      const keep = fn(...args);
      if (keep === false) return matched;
      tokens.push(keep);
      return ' ';
    });
  };

  // description after " // "
  const dm = text.match(/\s\/\/\s([\s\S]+)$/);
  if (dm) { out.description = dm[1].trim(); text = text.slice(0, dm.index); }

  // {deadline}
  eat(/\{([^}]+)\}/g, (_m, inner) => {
    const d = parseDatePhrase(inner);
    if (!d) return false;
    out.deadline = d.date;
    return { type: 'deadline', text: 'deadline ' + inner.trim() };
  });

  // #project  (supports #"Two Words" and #Two-Words)
  eat(/(^|\s)#("([^"]+)"|[\w-]+)/g, (_m, sp, _q, quoted) => {
    const name = (quoted || _q).replace(/^"|"$/g, '');
    const p = findProject(name);
    if (p) { out.projectId = p.id; return { type: 'project', text: '#' + p.name, id: p.id }; }
    out._newProject = name;
    return { type: 'project-new', text: '#' + name };
  });

  // /section
  eat(/(^|\s)\/("([^"]+)"|[\w-]+)/g, (_m, sp, _q, quoted) => {
    const name = (quoted || _q).replace(/^"|"$/g, '');
    const sec = state.sections.find((s) => s.name.toLowerCase() === name.toLowerCase() && (!out.projectId || s.projectId === out.projectId));
    if (sec) { out.sectionId = sec.id; return { type: 'section', text: '/' + sec.name, id: sec.id }; }
    out._newSection = name;
    return { type: 'section-new', text: '/' + name };
  });

  // @label
  eat(/(^|\s)@("([^"]+)"|[\w-]+)/g, (_m, sp, _q, quoted) => {
    const name = (quoted || _q).replace(/^"|"$/g, '');
    out.labels.push(name);
    return { type: 'label', text: '@' + name, isNew: !getLabel(name) };
  });

  // +energy
  eat(/(^|\s)\+(deep|focus|light|shallow|admin|creative|social)\b/gi, (_m, sp, kind) => {
    const k = kind.toLowerCase();
    out.energy = ['deep', 'focus', 'creative'].includes(k) ? 'deep' : ['light', 'shallow', 'admin'].includes(k) ? 'light' : 'social';
    return { type: 'energy', text: '+' + k };
  });

  // priority: p1..p4, !!1
  eat(/(^|\s)(?:p([1-4])|!!([1-4]))\b/gi, (_m, sp, a, b) => {
    out.priority = parseInt(a || b, 10);
    return { type: 'priority', text: 'P' + out.priority };
  });

  // duration: "for 90m", "for 1h30", "45min", "2 hrs"
  eat(/(^|\s)(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)(?:\s*(\d+)\s*(?:m|min|mins)?)?\b/gi, (_m, sp, h, _u, mm) => {
    out.duration = Math.round(parseFloat(h) * 60) + (mm ? parseInt(mm, 10) : 0);
    return { type: 'duration', text: durLabel(out.duration) };
  });
  eat(/(^|\s)(?:for\s+)?(\d{1,3})\s*(m|min|mins|minutes)\b/gi, (_m, sp, mm) => {
    if (out.duration) return false;
    out.duration = parseInt(mm, 10);
    return { type: 'duration', text: durLabel(out.duration) };
  });

  // recurrence
  eat(/(^|\s)((?:every|each)\s+(?:other\s+|\d+\s+)?[a-z0-9,&\s]{2,28}?)(?=\s+(?:at|from|for|starting|#|@|p[1-4]|$)|$)/gi, (_m, sp, phrase) => {
    const rule = parseRecurrence(phrase.trim());
    if (!rule) return false;
    out.due = { ...(out.due || {}), recurring: phrase.trim(), rule };
    return { type: 'recur', text: phrase.trim() };
  });

  // time range "9-11am", "from 2pm to 4pm"
  eat(/(^|\s)(?:from\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to|until)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/gi, (_m, sp, a, b) => {
    let t2 = parseTimePhrase(b);
    if (!t2) return false;
    let t1 = parseTimePhrase(a);
    if (!t1 && /am|pm/i.test(b)) t1 = parseTimePhrase(a + b.replace(/[\d:\s]/g, ''));
    if (!t1) return false;
    out.due = { ...(out.due || {}), time: t1 };
    const mins = (+t2.split(':')[0] * 60 + +t2.split(':')[1]) - (+t1.split(':')[0] * 60 + +t1.split(':')[1]);
    if (mins > 0) out.duration = mins;
    return { type: 'time', text: `${a.trim()}–${b.trim()}` };
  });

  // explicit time "at 3pm" / "3:30pm"
  eat(/(^|\s)(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}|noon|midnight)\b/gi, (_m, sp, phrase) => {
    const t = parseTimePhrase(phrase);
    if (!t) return false;
    out.due = { ...(out.due || {}), time: t };
    return { type: 'time', text: phrase.trim() };
  });

  // dates — longest phrases first
  const datePatterns = [
    /(^|\s)(in\s+(?:a|an|\d+)\s*(?:day|week|month|year)s?)\b/i,
    /(^|\s)(\d+\s*(?:day|week)s?\s+from\s+(?:now|today))\b/i,
    /(^|\s)((?:next|this|coming)\s+(?:week|month|year|weekend|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i,
    /(^|\s)((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)\b/i,
    /(^|\s)(\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(?:,?\s+\d{4})?)\b/i,
    /(^|\s)(\d{4}-\d{1,2}-\d{1,2})\b/,
    /(^|\s)(\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?)\b/,
    /(^|\s)(today|tod|tomorrow|tmr|tmrw|yesterday|tonight|eod|eow|eom|weekend|end of (?:day|week|month))\b/i,
    /(^|\s)(mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  ];
  for (const re of datePatterns) {
    if (out.due?.date) break;
    const m = text.match(re);
    if (!m) continue;
    const d = parseDatePhrase(m[2]);
    if (!d) continue;
    out.due = { ...(out.due || {}), date: d.date, ...(d.time && !out.due?.time ? { time: d.time } : {}) };
    tokens.push({ type: 'date', text: m[2].trim() });
    text = text.replace(re, ' ');
  }

  // recurrence with no explicit date starts today
  if (out.due?.recurring && !out.due.date) out.due.date = today();

  out.content = text.replace(/\s{2,}/g, ' ').trim();
  out.tokens = tokens;
  return out;
}

const durLabel = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);

function findProject(name) {
  const n = name.toLowerCase().replace(/-/g, ' ');
  return state.projects.find((p) => p.name.toLowerCase() === n)
      || state.projects.find((p) => p.name.toLowerCase().replace(/\s/g, '') === name.toLowerCase().replace(/-/g, ''))
      || state.projects.find((p) => p.name.toLowerCase().startsWith(n));
}

/** Human summary for the composer pill row. */
export function describeParse(p) {
  const out = [];
  if (p.due?.date) out.push({ cls: 'd', text: dateLabel(p.due) });
  if (p.due?.recurring) out.push({ cls: 'd', text: '↻ ' + p.due.recurring });
  if (p.priority < 4) out.push({ cls: 'p', text: 'P' + p.priority });
  if (p.duration) out.push({ cls: '', text: durLabel(p.duration) });
  if (p.deadline) out.push({ cls: 'p', text: '⚑ ' + fmtDate(p.deadline) });
  p.labels.forEach((l) => out.push({ cls: 'l', text: '@' + l }));
  if (p.energy) out.push({ cls: '', text: '+' + p.energy });
  return out;
}
const dateLabel = (due) => fmtDate(due.date) + (due.time ? ', ' + fmtTime(due.time) : '');
