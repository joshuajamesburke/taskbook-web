/* ---------------------------------------------------------------
   recur.js — recurrence rule parsing ("every other monday") and
   next-occurrence computation.
   --------------------------------------------------------------- */
import { ymd, parseYmd, addDays, today, DOW_FULL, MON } from './util.js';

const DOW_MAP = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const ORD = { first: 1, second: 2, third: 3, fourth: 4, last: -1, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4 };

/**
 * Parse a recurrence phrase into a rule object.
 * Supports: every day / N days / weekday / weekend / week / mon,wed /
 *           other <unit> / month / N months / <day> of the month /
 *           first monday of the month / year / <month> <day>
 * Returns null when the phrase isn't a recurrence.
 */
export function parseRecurrence(text) {
  const s = String(text || '').toLowerCase().trim().replace(/^(every|each)\s+/, (m) => m);
  const m = s.match(/^(?:every|each)\s+(.+)$/);
  if (!m) return null;
  let body = m[1].trim();

  let interval = 1;
  const other = body.match(/^other\s+(.*)$/);
  if (other) { interval = 2; body = other[1].trim(); }
  const nth = body.match(/^(\d+)\s+(.*)$/);
  if (nth) { interval = parseInt(nth[1], 10); body = nth[2].trim(); }

  const base = { raw: text.trim(), interval };

  if (/^days?$/.test(body)) return { ...base, unit: 'day' };
  if (/^weeks?$/.test(body)) return { ...base, unit: 'week' };
  if (/^months?$/.test(body)) return { ...base, unit: 'month' };
  if (/^(years?|year)$/.test(body)) return { ...base, unit: 'year' };
  if (/^weekdays?$/.test(body) || body === 'workday' || body === 'work day') return { ...base, unit: 'day', only: [1, 2, 3, 4, 5] };
  if (/^weekends?$/.test(body)) return { ...base, unit: 'day', only: [0, 6] };
  if (/^morning|^evening|^night/.test(body)) return { ...base, unit: 'day' };

  // "first monday of the month"
  const ordM = body.match(/^(first|second|third|fourth|last|1st|2nd|3rd|4th)\s+([a-z]+)(?:\s+of\s+(?:the\s+)?month)?$/);
  if (ordM && DOW_MAP[ordM[2]] !== undefined) return { ...base, unit: 'month', nthDow: { n: ORD[ordM[1]], dow: DOW_MAP[ordM[2]] } };

  // "15th of the month" / "1st"
  const domM = body.match(/^(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+(?:the\s+)?month)?$/);
  if (domM) return { ...base, unit: 'month', dom: parseInt(domM[1], 10) };

  // "jan 5" yearly
  const ymM = body.match(/^([a-z]{3,9})\s+(\d{1,2})$/);
  if (ymM) { const mi = MON.findIndex((x) => ymM[1].startsWith(x.toLowerCase())); if (mi >= 0) return { ...base, unit: 'year', month: mi, dom: parseInt(ymM[2], 10) }; }

  // day-of-week list: "mon, wed, fri" / "monday"
  const parts = body.split(/[,&]|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
  const dows = parts.map((p) => DOW_MAP[p.replace(/s$/, '')] ?? DOW_MAP[p]).filter((x) => x !== undefined);
  if (dows.length && dows.length === parts.length) return { ...base, unit: 'week', dows };

  return null;
}

/** Next date strictly after `from` (YYYY-MM-DD) that satisfies the rule. */
export function nextOccurrence(due, from = today()) {
  const rule = due?.rule || parseRecurrence(due?.recurring || '');
  if (!rule) return null;
  const start = from || today();
  const iv = Math.max(1, rule.interval || 1);

  if (rule.unit === 'day') {
    let d = addDays(start, iv);
    if (rule.only) { let guard = 0; while (!rule.only.includes(parseYmd(d).getDay()) && guard++ < 40) d = addDays(d, 1); }
    return d;
  }
  if (rule.unit === 'week') {
    if (rule.dows?.length) {
      // next matching weekday, then skip forward whole weeks for the interval
      for (let i = 1; i <= 7; i++) {
        const d = addDays(start, i);
        if (rule.dows.includes(parseYmd(d).getDay())) return addDays(d, 7 * (iv - 1));
      }
      return null;
    }
    return addDays(start, 7 * iv);
  }
  if (rule.unit === 'month') {
    const d = parseYmd(start);
    // probe from the current month outwards; k = 0 can legitimately be the answer
    for (let k = 0; k < 36; k++) {
      const probe = new Date(d.getFullYear(), d.getMonth() + k * iv, 1);
      if (rule.nthDow) {
        const hit = nthDowOfMonth(probe.getFullYear(), probe.getMonth(), rule.nthDow.n, rule.nthDow.dow);
        if (hit && ymd(hit) > start) return ymd(hit);
        continue;
      }
      const dom = rule.dom || d.getDate();
      const last = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
      const cand = new Date(probe.getFullYear(), probe.getMonth(), Math.min(dom, last));
      if (ymd(cand) > start) return ymd(cand);
    }
    return null;
  }
  if (rule.unit === 'year') {
    const d = parseYmd(start);
    const mo = rule.month ?? d.getMonth(), dom = rule.dom ?? d.getDate();
    for (let y = d.getFullYear(); y < d.getFullYear() + 12; y += iv) {
      const cand = new Date(y, mo, dom);
      if (ymd(cand) > start) return ymd(cand);
    }
  }
  return null;
}

function nthDowOfMonth(year, month, n, dow) {
  if (n === -1) {
    const last = new Date(year, month + 1, 0);
    const shift = (last.getDay() - dow + 7) % 7;
    last.setDate(last.getDate() - shift);
    return last;
  }
  const first = new Date(year, month, 1);
  const shift = (dow - first.getDay() + 7) % 7;
  const d = new Date(year, month, 1 + shift + (n - 1) * 7);
  return d.getMonth() === month ? d : null;
}

/** Human-readable summary of a rule. */
export function describeRecurrence(rule) {
  if (!rule) return '';
  const iv = rule.interval > 1 ? (rule.interval === 2 ? 'other ' : `${rule.interval} `) : '';
  if (rule.only) return rule.only.length === 5 ? 'every weekday' : 'every weekend day';
  if (rule.unit === 'week' && rule.dows?.length) return `every ${iv}${rule.dows.map((d) => DOW_FULL[d]).join(', ')}`;
  if (rule.unit === 'month' && rule.nthDow) return `every ${rule.nthDow.n === -1 ? 'last' : ordinal(rule.nthDow.n)} ${DOW_FULL[rule.nthDow.dow]}`;
  if (rule.unit === 'month' && rule.dom) return `every ${iv}month on the ${ordinal(rule.dom)}`;
  if (rule.unit === 'year' && rule.month !== undefined) return `every year on ${MON[rule.month]} ${rule.dom}`;
  return `every ${iv}${rule.unit}${rule.interval > 1 && !iv.includes('other') ? 's' : ''}`;
}
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - n % 10 !== 10) * (n % 10)] || 'th');

/** Project the next N occurrences — used by the calendar and AI scheduler. */
export function occurrences(due, count = 8, from = today()) {
  const out = []; let cur = due?.date && due.date >= from ? due.date : from;
  if (due?.date && due.date >= from) out.push(due.date);
  for (let i = out.length; i < count; i++) {
    const nx = nextOccurrence(due, cur);
    if (!nx) break;
    out.push(nx); cur = nx;
  }
  return out;
}
