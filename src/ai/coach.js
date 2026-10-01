/* ---------------------------------------------------------------
   coach.js — the parts of the assistant that advise rather than
   restructure: what to do next, how the day looks, what the week
   actually produced, and turning raw notes into tasks.
   --------------------------------------------------------------- */
import { state, getProject, childrenOf, blockers, isBlocked, dependents, karmaStats, projectFamilyTasks } from '../store.js';
import { today, addDays, dayDiff, fmtDate, fmtDur, sum, sortBy, groupBy, uniq, ymd, parseYmd, DOW_FULL } from '../util.js';
import { urgency, inferEnergy } from './schedule.js';
import { estimateMinutes, detectArchetype, extractObject } from './decompose.js';
import { llmReady, provider, askJSON, serializeTasks } from './llm.js';
import { parseQuickAdd } from '../nlp.js';

const est = (t) => t.duration || estimateMinutes(t.content, detectArchetype(t.content));

/* ================================================================
   What should I do right now?
   ================================================================ */
export function nextUp({ limit = 5, minutes = null, energy = null } = {}) {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const pool = state.tasks.filter((t) => !t.completed && !childrenOf(t.id).some((c) => !c.completed));

  const scored = pool.map((t) => {
    let score = urgency(t);
    const reasons = [];
    const d = t.due?.date;

    if (d && d < today()) { { const n = -dayDiff(d, today()); reasons.push(`${n} day${n === 1 ? '' : 's'} overdue`); } }
    else if (d === today()) reasons.push('due today');
    if (t.deadline && dayDiff(t.deadline, today()) <= 3) reasons.push(`hard deadline ${fmtDate(t.deadline)}`);
    if (t.priority === 1) reasons.push('P1');

    const unblocks = dependents(t.id).length;
    if (unblocks) { score += unblocks * 10; reasons.push(`unblocks ${unblocks} task${unblocks > 1 ? 's' : ''}`); }

    if (isBlocked(t)) { score -= 1000; reasons.push(`blocked by “${blockers(t)[0].content}”`); }

    const e = inferEnergy(t);
    if (energy && e !== energy) score -= 30;
    else if (!energy) {
      // time-of-day fit
      const morning = nowMin < 12 * 60;
      if (e === 'deep' && morning) { score += 12; reasons.push('deep work, and it is still morning'); }
      if (e === 'light' && !morning) score += 8;
    }

    const m = est(t);
    if (minutes) {
      if (m > minutes * 1.15) { score -= 200; }
      else { score += 20 - Math.abs(minutes - m) / 8; reasons.push(`fits your ${minutes} minutes`); }
    }

    // a block already booked for now
    const booked = (t.timeBlock || []).find((b) => b.start.slice(0, 10) === today());
    if (booked) { score += 40; reasons.push(`time-blocked at ${booked.start.slice(11)}`); }

    if (!d && !t.priority) score -= 10;
    return { task: t, score, reasons, minutes: m, energy: e, blocked: isBlocked(t) };
  });

  return sortBy(scored, (x) => -x.score).slice(0, limit);
}

/* ================================================================
   Daily plan
   ================================================================ */
export async function dailyPlan(day = today()) {
  // `/brief` can be pointed at any day, so the wording follows the day asked for.
  const fd = fmtDate(day);
  const subj = day === today() ? 'Today' : fd;
  const when = day === today() ? 'today'
    : /^(Tomorrow|Yesterday|[A-Z][a-z]+day)$/.test(fd) ? fd.toLowerCase() : `on ${fd}`;
  const all = state.tasks.filter((t) => !t.completed);
  const due = all.filter((t) => t.due?.date && t.due.date <= day);
  const overdue = due.filter((t) => t.due.date < day);
  const blocked = due.filter(isBlocked);
  const ready = sortBy(due.filter((t) => !isBlocked(t)), (t) => -urgency(t));
  const load = sum(due.map(est));
  const cap = state.settings.dailyCapMin;
  const picks = [];
  let acc = 0;
  for (const t of ready) { if (acc + est(t) > cap * 0.85 && picks.length >= 3) break; picks.push(t); acc += est(t); }

  const sections = [];

  if (!due.length) {
    sections.push({ kind: 'note', title: `Nothing is due ${when}`, body: 'Either the day is genuinely clear, or work is sitting undated. The unscheduled list below is worth two minutes.' });
    const undated = sortBy(all.filter((t) => !t.due?.date && !isBlocked(t)), (t) => -urgency(t)).slice(0, 5);
    if (undated.length) sections.push({ kind: 'tasks', title: 'Undated, but ready to go', tasks: undated });
    return { day, sections, load: 0, cap, picks: [], summary: 'A clear day. Use it on the thing that has been waiting longest rather than on whatever arrives.' };
  }

  if (load > cap * 1.1) {
    const over = load - cap;
    sections.push({
      kind: 'warn', title: `${subj} is over capacity by ${fmtDur(over)}`,
      body: `${due.length} tasks totalling ${fmtDur(load)} against a ${fmtDur(cap)} day. Something will move — better to choose which now than to discover it at 6pm. The ${Math.max(0, due.length - picks.length)} lowest-ranked items are the natural candidates.`,
      tasks: ready.slice(picks.length, picks.length + 4),
    });
  }
  if (overdue.length) {
    sections.push({
      kind: 'warn', title: `${overdue.length} overdue`,
      body: overdue.length > 4
        ? 'A backlog this size stops being a to-do list and starts being background noise. Reschedule the ones you will not do today rather than letting them roll again.'
        : 'Clear these first — overdue work carries interest, and each roll makes the next one easier to justify.',
      tasks: overdue.slice(0, 5),
    });
  }
  if (blocked.length) {
    sections.push({
      kind: 'warn', title: `${blocked.length} due ${when} but blocked`,
      body: 'These cannot start until their blockers finish. If the blocker is someone else, chase it this morning — it is the only action available.',
      tasks: blocked.slice(0, 4),
    });
  }

  sections.push({
    kind: 'picks', title: day === today() ? `Today's ${picks.length}` : `${picks.length} for ${subj}`,
    body: `${fmtDur(acc)} of committed work, leaving ${fmtDur(Math.max(0, cap - acc))} for the interruptions that always arrive.`,
    tasks: picks,
  });

  const deep = picks.filter((t) => inferEnergy(t) === 'deep');
  if (deep.length) sections.push({
    kind: 'note', title: 'Protect the morning',
    body: `${deep.length} of these need real concentration (${deep.map((t) => `“${short(t.content)}”`).join(', ')}). Put ${deep.length > 1 ? 'them' : 'it'} before the first meeting — afternoon focus is worth roughly half of morning focus for the same clock time.`,
  });

  const upcoming = all.filter((t) => t.deadline && dayDiff(t.deadline, day) > 0 && dayDiff(t.deadline, day) <= 5);
  if (upcoming.length) sections.push({
    kind: 'note', title: 'Coming up',
    body: upcoming.slice(0, 3).map((t) => `“${short(t.content)}” — ${fmtDate(t.deadline)}`).join(' · '),
    tasks: upcoming.slice(0, 3),
  });

  const summary = load > cap * 1.1
    ? `You have committed to ${fmtDur(load)} in a ${fmtDur(cap)} day. This plan keeps the ${picks.length} that matter most and flags the rest for a decision.`
    : `${due.length} due, ${fmtDur(load)} of work in a ${fmtDur(cap)} day. Comfortable — the risk today is drift, not overload.`;

  if (llmReady()) {
    try {
      const r = await askJSON({
        system: 'You are a concise, unsentimental planning coach. Two sentences maximum. No cheerleading.',
        prompt: `Today is ${DOW_FULL[parseYmd(day).getDay()]} ${day}. Due today:\n${serializeTasks(due, { withIds: false })}\nCapacity ${cap} minutes, committed ${load} minutes. ${overdue.length} overdue, ${blocked.length} blocked.\nWrite the opening line of this person's daily brief: what actually matters today and what to protect against.`,
        schemaHint: '{"summary":string}', maxTokens: 300,
      });
      if (r.summary) return { day, sections, load, cap, picks, summary: r.summary };
    } catch { /* fall through to local summary */ }
  }
  return { day, sections, load, cap, picks, summary };
}
const short = (s, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ================================================================
   Weekly review
   ================================================================ */
export function weeklyReview(weeksAgo = 0) {
  const end = addDays(today(), -7 * weeksAgo);
  const start = addDays(end, -6);
  const inRange = (d) => d >= start && d <= end;

  const done = state.tasks.filter((t) => t.completed && t.completedAt && inRange(ymd(new Date(t.completedAt))));
  const created = state.tasks.filter((t) => inRange(ymd(new Date(t.createdAt))));
  const slipped = state.tasks.filter((t) => !t.completed && t.due?.date && t.due.date < today() && t.due.date >= start);
  const stale = state.tasks.filter((t) => !t.completed && Date.now() - t.createdAt > 21 * 864e5 && !t.due?.date);

  const byProject = groupBy(done, (t) => t.projectId);
  const topProject = sortBy(Object.entries(byProject), ([, a]) => -a.length)[0];
  const doneMin = sum(done.map(est));
  const byDay = {};
  for (let d = start; d <= end; d = addDays(d, 1)) byDay[d] = done.filter((t) => ymd(new Date(t.completedAt)) === d).length;
  const bestDay = sortBy(Object.entries(byDay), ([, n]) => -n)[0];

  const observations = [];
  if (created.length > done.length * 1.4 && created.length > 5)
    observations.push({ tone: 'warn', text: `You added ${created.length} tasks and finished ${done.length}. At this intake rate the list grows about ${created.length - done.length} items a week — the backlog is not a queue, it is a leak.` });
  if (done.length && slipped.length / Math.max(1, done.length + slipped.length) > 0.3)
    observations.push({ tone: 'warn', text: `${slipped.length} of the ${done.length + slipped.length} things dated for this week did not happen. Dates that are routinely missed stop functioning as commitments — consider dating less and finishing more.` });
  if (topProject) observations.push({ tone: 'ok', text: `Most of the week went to **${getProject(topProject[0])?.name || 'an unnamed project'}** (${topProject[1].length} of ${done.length} completions). ${topProject[1].length / Math.max(1, done.length) > 0.6 ? 'That is real focus — worth knowing whether it was the right thing to focus on.' : 'Attention was spread across several projects.'}` });
  if (bestDay?.[1]) observations.push({ tone: 'ok', text: `Your strongest day was ${DOW_FULL[parseYmd(bestDay[0]).getDay()]} with ${bestDay[1]} completions. If that is a pattern rather than an accident, it is the day to defend from meetings.` });
  if (stale.length >= 5) observations.push({ tone: 'warn', text: `${stale.length} tasks have been open for over three weeks with no date. Most of these are decisions you have already made by not acting — delete them and the list starts telling the truth again.` });
  const p1done = done.filter((t) => t.priority === 1).length;
  if (done.length >= 5 && p1done === 0) observations.push({ tone: 'warn', text: 'Nothing marked P1 was completed this week. Either the priorities are wrong or the week was spent on whatever was closest to hand.' });
  if (!done.length) observations.push({ tone: 'warn', text: 'No completions recorded this week. If work happened but was not tracked, the review has nothing to work with — a two-minute daily close-out fixes it.' });

  return {
    start, end, done, created, slipped, stale, doneMin, byDay,
    topProject: topProject ? getProject(topProject[0]) : null,
    observations,
    karma: karmaStats(),
  };
}

/* ================================================================
   Project health
   ================================================================ */
export function projectHealth(project) {
  const tasks = projectFamilyTasks(project.id, { includeDone: true });
  const active = tasks.filter((t) => !t.completed);
  const done = tasks.filter((t) => t.completed);
  const pct = tasks.length ? Math.round((done.length / tasks.length) * 100) : 0;
  const lastDone = sortBy(done, (t) => -(t.completedAt || 0))[0];
  const idleDays = lastDone ? Math.floor((Date.now() - lastDone.completedAt) / 864e5) : null;
  const remaining = sum(active.map(est));
  const daysLeft = project.deadline ? dayDiff(project.deadline, today()) : null;
  const needPerDay = daysLeft && daysLeft > 0 ? remaining / daysLeft : null;

  // velocity: completions per day over the last 21 days
  const recent = done.filter((t) => t.completedAt > Date.now() - 21 * 864e5);
  const velocity = recent.length / 21;
  const etaDays = velocity > 0 ? Math.ceil(active.length / velocity) : null;

  return {
    pct, total: tasks.length, done: done.length, active: active.length,
    remaining, daysLeft, needPerDay, idleDays, velocity, etaDays,
    eta: etaDays ? addDays(today(), etaDays) : null,
    onTrack: daysLeft === null ? null : etaDays === null ? null : etaDays <= daysLeft,
  };
}

/* ================================================================
   Braindump → tasks
   ================================================================ */
const ACTION = /\b(need to|needs to|should|must|have to|going to|will|let'?s|todo|to do|action item|follow up|send|write|call|email|book|buy|check|review|fix|update|schedule|ask|confirm|draft|prepare|finish|start|build|create|set up|share|remind|order|pay|file|submit|chase|ship|publish|renew|arrange)\b/i;

/* Lines that look like commitments but aren't. */
const NOT_AN_ACTION = [
  /^(?:notes?|agenda|attendees|attending|present|apologies|context|background|summary|minutes|topics?|updates?)\b\s*:?/i,
  /:\s*$/,                                                             // a heading
  /^(?:we|i|they|he|she|it)\s+(?:went|discussed|reviewed|agreed|decided|talked|looked|covered|noted|said|walked|spoke|met)\b/i,
  /\bdecided\s+(?:not\s+)?to\b/i,                                     // a decision, already made
  /\b(?:is|are|was|were)\s+(?:mostly|already|now|still|currently)\b/i,  // status, not a task
  /^(?:fyi|note|nb)\b/i,
];
const ACTOR = /^([A-Z][a-z]{1,14})\s+(?:will|is going to|needs to|should|to)\s+/;
/** "Dana needs the Q3 numbers" — a request aimed at you, phrased as their need. */
const ACTOR_NEEDS = /^([A-Z][a-z]{1,14})\s+(?:needs|wants|is waiting on|is waiting for)\s+(?!to\b)(.+)$/;
const NOT_A_PERSON = /^(?:someone|somebody|anyone|everyone|nobody|we|they|it|the|this|that|there|please)$/i;
const SELF = /^(?:i|we|me|us)$/i;

export async function extractTasks(text, opts = {}) {
  if (llmReady()) {
    try { return await extractViaLLM(text, opts); } catch (e) { console.warn('LLM extract failed', e); }
  }
  const lines = String(text)
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/g)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => ({ bullet: /^[-*•–]|^\[[ x]\]/i.test(l), text: l.replace(/^[-*•–]\s*/, '').replace(/^\[[ x]\]\s*/i, '').trim() }));

  const out = [];
  for (const line of lines) {
    let raw = line.text;
    const bullet = line.bullet;
    if (raw.length < 6) continue;
    if (NOT_AN_ACTION.some((re) => re.test(raw))) continue;
    if (raw.split(/\s+/).length > 22) continue;             // a paragraph, not a task

    // "Dana needs X" is a request for you, so turn it into your action
    const needsM = raw.match(ACTOR_NEEDS);
    let requester = null;
    if (needsM && !NOT_A_PERSON.test(needsM[1])) { requester = needsM[1]; raw = `Send ${needsM[1]} ${needsM[2]}`; }

    if (!ACTION.test(raw)) continue;                       // no verb of commitment anywhere

    // who owns it — a named third party means this is really a "chase" item
    const actorM = raw.match(ACTOR);
    const actor = actorM && !SELF.test(actorM[1]) && !NOT_A_PERSON.test(actorM[1]) ? actorM[1] : null;

    let content = raw
      .replace(ACTOR, '')
      .replace(/^(?:we|i|you|they|he|she)\s+(?:need(?:s)? to|should|must|have to|will|are going to|is going to)\s+/i, '')
      .replace(/^(?:someone|somebody)\s+(?:needs? to|should|must)\s+/i, '')
      .replace(/^(?:action item|action|todo|to ?do|task|next step)\s*[:\-]\s*/i, '')
      .replace(/^let'?s\s+/i, '')
      .replace(/[.,;]+\s*$/, '');

    const urgent = /\b(urgent|asap|critical|immediately|top priority)\b/i.test(content);
    content = content.replace(/[,(]?\s*\b(urgent|asap|critical|top priority)\b\)?/gi, '').trim();

    const parsed = parseQuickAdd(content, { projectId: opts.projectId });
    // parseQuickAdd strips the date words, which can leave a dangling preposition
    let clean = (parsed.content || content)
      .replace(/\s+(?:by|before|on|at|due|until|for|in|to|this|next)\s*$/i, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/[.,;]+\s*$/, '')
      .trim();
    if (clean.length < 4) continue;
    clean = clean.charAt(0).toUpperCase() + clean.slice(1);
    if (actor) clean = `${clean} (${actor})`;

    out.push({
      content: clean,
      due: parsed.due,
      priority: urgent ? 1 : parsed.priority,
      duration: parsed.duration || quickEstimate(clean),
      labels: uniq([...(parsed.labels || []), ...(actor ? ['waiting'] : [])]),
      energy: parsed.energy,
      confidence: bullet || requester || /\b(need to|needs to|must|will|should|action item)\b/i.test(raw) ? 'high' : 'low',
      sourceLine: raw,
    });
  }
  return { tasks: dedupeExtracted(out).slice(0, 30), source: 'local' };
}

/* Extracted one-liners are small by nature — the archetype estimator is
   built for whole pieces of work and badly over-sizes them here. */
function quickEstimate(text) {
  const s = text.toLowerCase();
  if (/\b(call|email|send|reply|book|order|confirm|ask|remind|chase|forward|share)\b/.test(s)) return 15;
  if (/\b(review|check|read|update|file|submit|pay|renew)\b/.test(s)) return 30;
  if (/\b(write|draft|build|design|prepare|plan|research|investigate|create|set up)\b/.test(s)) return 60;
  return 30;
}
function dedupeExtracted(list) {
  const seen = new Set();
  return list.filter((t) => { const k = t.content.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

async function extractViaLLM(text, opts) {
  const res = await askJSON({
    system: 'You extract commitments from raw notes. You only return things somebody actually has to do — not context, decisions already made, or discussion. Each task starts with a verb and names a specific artefact.',
    prompt: `Today is ${today()}.\n\nNotes:\n"""\n${String(text).slice(0, 6000)}\n"""\n\nExtract the action items. Infer due dates from phrases like "by Friday" or "next week". Estimate each in minutes.`,
    schemaHint: '{"tasks":[{"content":string,"dueDate":string|null,"priority":1|2|3|4,"duration":number,"labels":string[]}]}',
    maxTokens: 1800,
  });
  return {
    tasks: (res.tasks || []).map((t) => ({
      content: String(t.content || '').trim(),
      due: t.dueDate ? { date: t.dueDate } : null,
      priority: [1, 2, 3, 4].includes(t.priority) ? t.priority : 4,
      duration: Math.max(10, Math.min(240, +t.duration || 30)),
      labels: Array.isArray(t.labels) ? t.labels.slice(0, 3) : [],
      confidence: 'high',
    })).filter((t) => t.content),
    source: provider(),
  };
}

/* ================================================================
   Rewriting helpers (used by critique fixes)
   ================================================================ */
export function rewriteVague(task) {
  const s = task.content.trim();
  const { obj } = extractObject(s.replace(/^(?:think about|look (?:at|into)|consider|explore|deal with|handle|sort out|work on|revisit|follow up on|touch base(?: on)?|circle back(?: on)?)\s+/i, ''));
  const arch = detectArchetype(s);
  const target = obj && obj.length > 2 ? obj : 'it';
  const byArch = {
    write: `Draft the first version of ${target}`,
    research: `Write a one-page recommendation on ${target}`,
    build: `Build a working first slice of ${target}`,
    design: `Produce a low-fidelity version of ${target}`,
    fix: `Reproduce and isolate the problem in ${target}`,
    meeting: `Book 30 minutes about ${target} and send an agenda`,
    plan: `List the steps and owners for ${target}`,
    learn: `Work through the first section of ${target} and take notes`,
    admin: `Gather the documents needed for ${target}`,
    errand: `Order ${target}`,
  };
  const suggestion = byArch[arch] || `Write down what "done" means for ${target}, then do the first step`;
  return { original: s, suggestion, why: 'Starts with a verb and names an artefact you could hold up at the end — which makes it possible to finish, and to tell that it is finished.' };
}

export function boundScope(task) {
  const s = task.content;
  const m = s.match(/\b(all|every|everything|entire|fully|complete(?:ly)?|perfect|polish|optimi[sz]e|improve|clean ?up)\b/i);
  const word = m?.[1]?.toLowerCase() || 'this';
  const bounds = {
    all: 'the top 10 by usage', every: 'the top 10 by usage', everything: 'the three that matter most',
    entire: 'the highest-traffic section', fully: 'to the point where the main path works',
    complete: 'to a reviewable first version', completely: 'to a reviewable first version',
    perfect: 'to "good enough to ship"', polish: 'the three roughest edges',
    optimize: 'until it is 2× faster, then stop', optimise: 'until it is 2× faster, then stop',
    improve: 'by one measurable step (name the number)', 'clean up': 'the five worst offenders',
    cleanup: 'the five worst offenders',
  };
  const bound = bounds[word] || 'a specific, countable subset';
  return {
    original: s,
    suggestion: s.replace(new RegExp(`\\b${m?.[1] || ''}\\b`, 'i'), '').replace(/\s{2,}/g, ' ').trim() + ` — ${bound}`,
    why: `“${m?.[1] || word}” has no end state, so the task can absorb unlimited time. Replacing it with a countable target makes the task finishable and the estimate meaningful.`,
  };
}

/** Suggested duration for tasks that have none. */
export const inferDuration = (t) => estimateMinutes(t.content + ' ' + (t.description || ''), detectArchetype(t.content));
