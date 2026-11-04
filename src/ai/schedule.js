/* ---------------------------------------------------------------
   schedule.js — time blocking.

   Packs tasks into real calendar slots, respecting working hours,
   dependencies, deadlines, energy rhythm and a daily deep-work cap.
   Long tasks are split into sessions rather than dropped in whole.
   --------------------------------------------------------------- */
import { state, getTask, topoSort, blockers, capacityForDay } from '../store.js';
import { today, addDays, dayDiff, parseYmd, pad, hhmmToMin, minToHhmm, fmtDur, fmtDate, sum, sortBy } from '../util.js';
import { estimateMinutes, detectArchetype } from './decompose.js';
import { busyOn } from '../gcal.js';
/* removed: unused import from './llm.js' */

const MAX_SESSION = 90;      // no single block longer than this
const MIN_SESSION = 25;      // don't create scraps smaller than this

/** Even session length for a task of `total` minutes. */
export function sessionTarget(total) {
  if (total <= MAX_SESSION) return total;
  const n = Math.ceil(total / MAX_SESSION);
  return Math.max(MIN_SESSION, Math.round(total / n / 5) * 5);
}

export const slotKey = (day, min) => `${day}T${minToHhmm(min)}`;
export const parseSlot = (s) => ({ day: s.slice(0, 10), min: hhmmToMin(s.slice(11)) });

/* ---------------------- day model ---------------------- */
function dayWindows(day) {
  const s = state.settings;
  if (!s.workDays.includes(parseYmd(day).getDay())) return [];
  const start = hhmmToMin(s.workStart), end = hhmmToMin(s.workEnd);
  const lunchStart = hhmmToMin(s.lunch.start), lunchEnd = lunchStart + s.lunch.len;
  if (lunchStart > start && lunchEnd < end) return [[start, lunchStart], [lunchEnd, end]];
  return [[start, end]];
}

/** Occupied intervals on a day from already-pinned work. */
function pinned(day, exclude = new Set()) {
  const out = [];
  for (const t of state.tasks) {
    if (t.completed || exclude.has(t.id)) continue;
    for (const b of t.timeBlock || []) {
      if (b.start.slice(0, 10) !== day) continue;
      out.push([hhmmToMin(b.start.slice(11)), hhmmToMin(b.end.slice(11)), t.id]);
    }
    // a due date+time with a duration acts as a fixed appointment
    if (!(t.timeBlock || []).length && t.due?.date === day && t.due.time) {
      const s = hhmmToMin(t.due.time);
      out.push([s, s + (t.duration || 30), t.id]);
    }
  }
  for (const [s, e] of busyOn(day)) out.push([s, e, null]);   // meetings in Google Calendar
  return sortBy(out, (x) => x[0]);
}

/** Free gaps on a day, honouring buffers between blocks. */
export function freeSlots(day, exclude = new Set()) {
  const gap = state.settings.breakMin;
  const busy = pinned(day, exclude);
  // the part of today that has already gone isn't free: a block at 6 PM is no use at 8
  const now = new Date();
  const from = day === today() ? Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5 : 0;
  const out = [];
  for (const [ws, we] of dayWindows(day)) {
    let cur = Math.max(ws, from);
    if (we - cur < MIN_SESSION) continue;
    for (const [bs, be] of busy) {
      if (be <= ws || bs >= we) continue;
      if (bs - cur >= MIN_SESSION) out.push([cur, bs - gap]);
      cur = Math.max(cur, be + gap);
    }
    if (we - cur >= MIN_SESSION) out.push([cur, we]);
  }
  return out.filter(([a, b]) => b - a >= MIN_SESSION);
}

/* ---------------------- energy rhythm ---------------------- */
/** Score how well a start-time suits a task's energy type (0..1). */
function energyFit(energy, startMin) {
  const s = state.settings;
  const ws = hhmmToMin(s.workStart), we = hhmmToMin(s.workEnd);
  const pos = (startMin - ws) / Math.max(60, we - ws);      // 0 = start of day, 1 = end
  if (energy === 'deep') return pos < 0.35 ? 1 : pos < 0.6 ? 0.7 : 0.35;
  if (energy === 'light') return pos > 0.6 ? 1 : pos > 0.35 ? 0.75 : 0.5;
  if (energy === 'social') return pos > 0.25 && pos < 0.8 ? 1 : 0.6;
  return 0.75;
}
function inferEnergy(t) {
  if (t.energy) return t.energy;
  const a = detectArchetype(t.content);
  if (['meeting', 'hire'].includes(a)) return 'social';
  if (['errand', 'admin', 'health'].includes(a)) return 'light';
  if (['write', 'build', 'research', 'design', 'fix', 'migrate', 'plan', 'learn', 'finance'].includes(a)) return 'deep';
  return (t.duration || 60) >= 60 ? 'deep' : 'light';
}

/* ---------------------- urgency ordering ---------------------- */
export function urgency(t) {
  const d = t.deadline || t.due?.date;
  let score = (4 - t.priority) * 22;
  if (d) {
    const days = dayDiff(d, today());
    score += days < 0 ? 140 : days === 0 ? 110 : days <= 2 ? 80 : days <= 7 ? 50 : days <= 14 ? 25 : 8;
  }
  if (t.deadline) score += 18;                 // hard deadline beats a soft due date
  score += Math.min(20, (state.tasks.filter((x) => (x.dependsOn || []).includes(t.id) && !x.completed).length) * 8);
  const ageDays = (Date.now() - t.createdAt) / 864e5;
  score += Math.min(12, ageDays / 4);
  return score;
}

/* ---------------------- the planner ---------------------- */
/**
 * @param {object[]} tasks           tasks to place
 * @param {{from?:string, days?:number, replan?:boolean}} opts
 * @returns {{blocks:array, unplaced:array, notes:string[], byDay:object}}
 */
export function planSchedule(tasks, opts = {}) {
  const from = opts.from || today();
  const horizon = opts.days || 14;
  const replan = opts.replan !== false;
  const exclude = replan ? new Set(tasks.map((t) => t.id)) : new Set();

  const est = (t) => t.duration || estimateMinutes(t.content, detectArchetype(t.content));
  const queue = topoSort(sortBy(tasks.filter((t) => !t.completed), (t) => -urgency(t)))
    .filter((t) => est(t) >= 5);

  // running per-day free space, deep-work usage
  const free = {}, deepUsed = {}, placedEnd = {};
  const dayList = [];
  for (let i = 0; i < horizon; i++) {
    const d = addDays(from, i);
    dayList.push(d);
    free[d] = freeSlots(d, exclude);
    deepUsed[d] = 0;
  }

  const blocks = [], unplaced = [], notes = [];

  for (const task of queue) {
    let remaining = est(task);
    const energy = inferEnergy(task);
    // A deadline is a hard wall; a due date is only a target to aim at. One
    // that has already passed constrains nothing — it just means start now.
    const hard = task.deadline && task.deadline >= from ? task.deadline : null;
    const soft = task.due?.date && task.due.date >= from ? task.due.date : null;
    // earliest start: after every blocker's last placed block
    let earliest = from;
    for (const b of blockers(task)) {
      const e = placedEnd[b.id] || (b.due?.date ? addDays(b.due.date, 1) : null);
      if (e && e > earliest) earliest = e;
    }

    // Split evenly rather than max-session-then-remainder: 100 minutes becomes
    // two 50s, not a 90 and an orphan 10 nobody would ever sit down for.
    const target = sessionTarget(remaining);

    const sessions = [];
    let guard = 0;
    while (remaining >= 5 && guard++ < 40) {
      const want = remaining - target < MIN_SESSION ? remaining : target;
      const pick = bestSlot({ dayList, free, deepUsed, earliest, hard, soft, energy, need: Math.min(want, MAX_SESSION), remaining });
      if (!pick) break;
      const { day, idx, start, len } = pick;
      const [s, e] = free[day][idx];
      // carve the chosen span out of the gap
      const gaps = [];
      if (start - s >= MIN_SESSION) gaps.push([s, start]);
      if (e - (start + len) >= MIN_SESSION) gaps.push([start + len + state.settings.breakMin, e]);
      free[day].splice(idx, 1, ...gaps);
      free[day] = free[day].filter(([a, b]) => b - a >= MIN_SESSION);
      if (energy === 'deep') deepUsed[day] += len;
      sessions.push({ day, start, len });
      remaining -= len;
    }

    if (!sessions.length) {
      unplaced.push({ task, reason: reasonFor(task, hard, from, horizon) });
      continue;
    }
    sessions.sort((a, b) => (a.day + pad(a.start)).localeCompare(b.day + pad(b.start)));
    const last = sessions[sessions.length - 1];
    placedEnd[task.id] = last.day;
    sessions.forEach((s, i) => blocks.push({
      taskId: task.id, task,
      start: `${s.day}T${minToHhmm(s.start)}`,
      end: `${s.day}T${minToHhmm(s.start + s.len)}`,
      day: s.day, minutes: s.len, energy,
      session: i + 1, sessions: sessions.length,
    }));
    if (remaining >= 5) notes.push(`“${task.content}” only partly fits — ${fmtDur(remaining)} still unplaced.`);
    if (hard && last.day > hard) notes.push(`“${task.content}” cannot finish before its deadline (${fmtDate(hard)}) at the current pace.`);
    else if (soft && last.day > soft) notes.push(`“${task.content}” lands after its due date (${fmtDate(soft)}).`);
  }

  const byDay = {};
  for (const b of blocks) (byDay[b.day] ||= []).push(b);
  Object.values(byDay).forEach((a) => a.sort((x, y) => x.start.localeCompare(y.start)));

  return { blocks, unplaced, notes, byDay, from, days: horizon };
}

/* Snug first: a session that fits its gap whole, and never a remainder too small to sit down for. Taking whatever
   fitted made 30-minute scraps before lunch and a 20-minute "3 of 3" the next morning. Only when nothing meets that
   (a calendar cut into pieces) does it settle for any gap, so a fragmented week still gets its work placed. */
function bestSlot(opts) {
  return pickSlot(opts, true) || pickSlot(opts, false);
}

function pickSlot({ dayList, free, deepUsed, earliest, hard, soft, energy, need, remaining }, strict) {
  let best = null;
  for (const day of dayList) {
    if (day < earliest) continue;
    if (hard && day > hard) break;
    const cap = state.settings.deepWorkCapMin;
    for (let i = 0; i < free[day].length; i++) {
      const [s, e] = free[day][i];
      const avail = e - s;
      if (avail < MIN_SESSION) continue;
      const len = Math.min(need, avail, MAX_SESSION);
      if (len < Math.min(MIN_SESSION, need)) continue;
      if (strict && remaining - len > 0 && remaining - len < MIN_SESSION) continue;
      if (energy === 'deep' && deepUsed[day] + len > cap && deepUsed[day] > 0) continue;
      const dayCost = dayList.indexOf(day) * 6;                     // prefer earlier days
      const fit = energyFit(energy, s) * 26;
      const waste = (avail - len) / 60;                             // prefer snug fits
      const partial = strict ? (need - len) / 4 : 0;                // and a gap that holds the whole session
      // pull work in front of its due date, and harder in front of a real deadline
      const softBoost = soft ? (day <= soft ? 8 : -14) : 0;
      const urgencyBoost = hard ? Math.max(0, 10 - dayDiff(hard, day)) * 2 : softBoost;
      const score = fit + urgencyBoost - dayCost - waste - partial;
      if (!best || score > best.score) best = { day, idx: i, start: s, len, score };
    }
    if (best && best.day === day && best.score > 20) break;          // good enough, stop scanning
  }
  return best;
}

function reasonFor(task, hard, from, horizon) {
  if (hard && dayDiff(hard, from) < 1) return `No working time remains before its ${fmtDate(hard)} deadline.`;
  const need = task.duration || estimateMinutes(task.content, detectArchetype(task.content));
  if (need > MAX_SESSION * 6) return `Needs ${fmtDur(need)} — too large to place. Break it down first.`;
  return `No free slot in the next ${horizon} days. The calendar is full.`;
}

/* ---------------------- apply / clear ---------------------- */
export function applyPlan(plan, { clearFirst = true } = {}) {
  const byTask = {};
  for (const b of plan.blocks) (byTask[b.taskId] ||= []).push({ start: b.start, end: b.end });
  if (clearFirst) for (const id of Object.keys(byTask)) { const t = getTask(id); if (t) t.timeBlock = []; }
  for (const [id, arr] of Object.entries(byTask)) {
    const t = getTask(id); if (!t) continue;
    t.timeBlock = arr;
    const first = arr[0].start.slice(0, 10);
    if (!t.due?.date || t.due.date < first) t.due = { ...(t.due || {}), date: first };
    if (!t.duration) t.duration = sum(arr.map((b) => hhmmToMin(b.end.slice(11)) - hhmmToMin(b.start.slice(11))));
  }
  return Object.keys(byTask).length;
}
export function clearBlocks(tasks) { tasks.forEach((t) => { t.timeBlock = []; }); }

/** Human explanation of what the planner did and why. */
export function explainPlan(plan) {
  const days = Object.keys(plan.byDay).sort();
  if (!days.length) return 'Nothing could be placed — there is no free working time in the window.';
  const total = sum(plan.blocks.map((b) => b.minutes));
  const deep = sum(plan.blocks.filter((b) => b.energy === 'deep').map((b) => b.minutes));
  const chunked = new Set(plan.blocks.filter((b) => b.sessions > 1).map((b) => b.taskId)).size;
  const lines = [
    `Placed **${fmtDur(total)}** across **${days.length} day${days.length > 1 ? 's' : ''}** (${fmtDate(days[0])} – ${fmtDate(days[days.length - 1])}).`,
    `Deep work went into the first part of each day, where it is cheapest, and no day exceeds your ${fmtDur(state.settings.deepWorkCapMin)} concentration ceiling. ${fmtDur(deep)} of it across the whole window.`,
  ];
  if (chunked) lines.push(`${chunked} task${chunked > 1 ? 's were' : ' was'} split into sessions rather than booked as one unbroken block; nothing runs longer than ${MAX_SESSION} minutes without a break.`);
  if (plan.unplaced.length) lines.push(`**${plan.unplaced.length} could not be placed.** ${plan.unplaced[0].reason}`);
  if (plan.notes.length) lines.push(plan.notes.slice(0, 3).join(' '));
  return lines.join('\n\n');
}

/** Load per day for the next N days — used by the workload bar. */
export function loadProfile(days = 14, from = today()) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const booked = sum(state.tasks.filter((t) => !t.completed).flatMap((t) => (t.timeBlock || []).filter((b) => b.start.slice(0, 10) === d).map((b) => hhmmToMin(b.end.slice(11)) - hhmmToMin(b.start.slice(11)))));
    const due = sum(state.tasks.filter((t) => !t.completed && t.due?.date === d && !(t.timeBlock || []).length).map((t) => t.duration || estimateMinutes(t.content, detectArchetype(t.content))));
    out.push({ day: d, booked, due, total: booked + due, capacity: capacityForDay(d) });
  }
  return out;
}
export { MAX_SESSION, inferEnergy };
