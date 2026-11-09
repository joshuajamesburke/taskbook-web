/* ---------------------------------------------------------------
   dashboard/report.js — turns the daily rows into answers to the
   questions worth deciding on: do people come back, does the guided
   start work, is Assist earning its place, what to build or cut, and
   what is broken. No DOM and no store, so it can be run on its own.

   Dates are UTC day numbers, as the rows are. A rate carries its
   count ({n, of}), because with few accounts "60%" hides that it is
   three people.
   --------------------------------------------------------------- */
const dayN = (d) => Date.parse(`${d}T00:00:00Z`) / 864e5;
const dayS = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const COMMANDS = [['cmd_brief', '/brief'], ['cmd_breakdown', '/breakdown'], ['cmd_review', '/review'], ['cmd_timeblock', '/timeblock'], ['cmd_extract', '/extract'], ['cmd_week', '/week']];
const CMD_KEYS = COMMANDS.map(([k]) => k);
const FUNNEL = [
  ['ob_start', 'Started'], ['ob_step_2', 'Reached hours'], ['ob_step_3', 'Reached connections'],
  ['ob_step_4', 'Reached the brain dump'], ['ob_dump', 'Wrote a brain dump'], ['ob_planned', 'Added Assist’s plan'],
];
const FEATURES = [
  [['ask', ...CMD_KEYS], 'Assist, any use'], [['ask'], 'Assist, in their own words'], [CMD_KEYS, 'Assist, / commands'],
  [['ask_voice', 'voice_quick'], 'Voice'], [['add_manual'], 'Adding tasks by hand'], [['drag'], 'Dragging tasks'],
  [['view_today'], 'Today'], [['view_upcoming'], 'Upcoming'], [['view_inbox'], 'Inbox'], [['view_project'], 'Projects'],
  [['view_planner'], 'Planner'], [['view_stats'], 'Insights'], [['view_completed'], 'Completed'], [['view_filter'], 'Saved filters'],
  [['view_label'], 'Labels'], [['view_incoming'], 'Incoming'], [['layout_board'], 'Switched to board'], [['layout_calendar'], 'Switched to calendar'],
  [['fix_applied'], 'One-click plan fixes'],
];
/* Below this a percentage is mostly noise, so the readouts say so rather than reach for a conclusion. */
export const MIN_ACCOUNTS = 5;

export const pct = (r) => (r && r.of ? Math.round((r.n / r.of) * 100) : null);
const rate = (n, of) => ({ n, of });

export function buildReport(rows, { days = 30, today = new Date().toISOString().slice(0, 10) } = {}) {
  const end = dayN(today), from = end - days + 1;
  const first = new Map(), seen = new Map();
  for (const r of rows) {
    const n = dayN(r.day);
    if (!first.has(r.pid) || n < first.get(r.pid)) first.set(r.pid, n);
    if (!seen.has(r.pid)) seen.set(r.pid, new Map());
    seen.get(r.pid).set(n, r);
  }

  // each account's activity in the range: counts added up, the latest snapshot
  const accounts = new Map();
  for (const r of rows) {
    const n = dayN(r.day);
    if (n < from || n > end) continue;
    const a = accounts.get(r.pid) || { counts: {}, snapshot: {}, last: -Infinity, days: 0 };
    a.days++;
    for (const [k, v] of Object.entries(r.counts || {})) a.counts[k] = (a.counts[k] || 0) + v;
    if (n > a.last) { a.last = n; a.snapshot = { ...a.snapshot, ...r.snapshot }; }
    accounts.set(r.pid, a);
  }
  const list = [...accounts.values()];
  const active = list.length, accountDays = list.reduce((s, a) => s + a.days, 0);
  const total = (k) => list.reduce((s, a) => s + (a.counts[k] || 0), 0);
  const users = (keys) => list.filter((a) => keys.some((k) => a.counts[k] > 0)).length;
  const sumSnap = (k) => list.reduce((s, a) => s + (a.snapshot[k] || 0), 0);

  const daily = [];
  for (let n = from; n <= end; n++) {
    let on = 0, fresh = 0;
    for (const [pid, m] of seen) if (m.has(n)) { on++; if (first.get(pid) === n) fresh++; }
    daily.push({ day: dayS(n), active: on, fresh });
  }
  const fresh = [...first.values()].filter((n) => n >= from && n <= end).length;

  // came back: of accounts old enough to have had the chance
  let cameBackOf = 0, cameBack = 0;
  for (const [pid, f] of first) {
    if (f > end - 7 || f < from - 7) continue;
    cameBackOf++;
    if ([...seen.get(pid).keys()].some((n) => n > f && n <= f + 7)) cameBack++;
  }

  // signup weeks (Monday, UTC), last eight; a week still in progress is left blank rather than read as a drop
  const weeks = new Map();
  for (const [pid, f] of first) {
    const monday = f - ((((new Date(f * 864e5).getUTCDay() + 6) % 7)));
    if (!weeks.has(monday)) weeks.set(monday, []);
    weeks.get(monday).push(pid);
  }
  const cohorts = [...weeks.entries()].sort((a, b) => b[0] - a[0]).slice(0, 8).map(([monday, pids]) => ({
    week: dayS(monday), size: pids.length,
    weeks: [1, 2, 3, 4].map((k) => {
      let of = 0, n = 0;
      for (const pid of pids) {
        const f = first.get(pid);
        if (f + 7 * k + 6 > end) continue;
        of++;
        if ([...seen.get(pid).keys()].some((d) => d >= f + 7 * k && d <= f + 7 * k + 6)) n++;
      }
      return of ? rate(n, of) : null;
    }),
  }));

  // what a new account did on its first day
  const newcomers = [...first.entries()].filter(([, n]) => n >= from && n <= end).map(([pid, n]) => seen.get(pid).get(n));
  const firstDay = (keys) => newcomers.filter((r) => keys.some((k) => r.counts?.[k] > 0)).length;

  const funnelBase = users(['ob_start']);
  const funnel = FUNNEL.map(([k, label]) => ({ label, n: users([k]), of: funnelBase }));

  const changes = total('ask_applied') + total('cmd_change');
  const undone = total('ask_undone') + total('cmd_undone');
  const calls = total('ai_shared') + total('ai_claude') + total('ai_gemini');
  const asked = total('q_answered') + total('q_skipped');
  const assistUsers = users(['ask', ...CMD_KEYS]);
  const madeByAI = sumSnap('ai_made_30');
  const assist = {
    users: rate(assistUsers, active),
    questions: total('ask'), commands: CMD_KEYS.reduce((s, k) => s + total(k), 0),
    changes, undone: rate(undone, changes),
    answered: rate(total('q_answered'), asked),
    tasksDone: rate(sumSnap('ai_done_30'), madeByAI), tasksFixed: rate(sumSnap('ai_fixed_30'), madeByAI),
    failed: rate(total('ai_fail'), calls), calls,
    sharedPerAccountDay: accountDays ? total('ai_shared') / accountDays : 0,
    limited: users(['ai_limit']),
    commandUse: COMMANDS.map(([k, label]) => ({ label, n: users([k]), of: active, uses: total(k) })).sort((a, b) => b.n - a.n),
  };

  const features = FEATURES.map(([keys, label]) => ({ label, n: users(keys), of: active })).sort((a, b) => b.n - a.n);
  const connected = (k) => list.filter((a) => a.snapshot[k] === true).length;
  const connections = [['gcal', 'Google Calendar'], ['canvas', 'Canvas'], ['gmail', 'Gmail'], ['todoist', 'Todoist']]
    .map(([k, label]) => ({ label, n: connected(k), of: active })).sort((a, b) => b.n - a.n);

  const breakdown = (k, labels) => Object.entries(labels).map(([v, label]) => ({ label, n: list.filter((a) => a.snapshot[k] === v).length, of: active })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  const audience = {
    uses: [['ob_use_school', 'School'], ['ob_use_work', 'Work'], ['ob_use_side', 'A side project'], ['ob_use_life', 'Life admin']].map(([k, label]) => ({ label, n: users([k]), of: funnelBase })).sort((a, b) => b.n - a.n),
    device: breakdown('device', { computer: 'Computer', phone: 'Phone', tablet: 'Tablet' }),
    browser: breakdown('browser', { chrome: 'Chrome', safari: 'Safari', edge: 'Edge', firefox: 'Firefox', other: 'Other' }),
    engine: breakdown('engine', { shared: 'Taskbook’s model', claude: 'Their own Claude key', gemini: 'Their own Gemini key', device: 'On-device' }),
    tasks: breakdown('tasks', { '0': 'No open tasks', '1-9': '1 to 9', '10-49': '10 to 49', '50-199': '50 to 199', '200+': '200 or more' }),
  };

  const problems = [
    ['Page errors', 'err_js'], ['Sync failures', 'err_sync'], ['Model calls that failed', 'ai_fail'], ['Assist answers that failed', 'ask_error'], ['Commands that failed', 'cmd_error'],
  ].map(([label, k]) => ({ label, times: total(k), accounts: users([k]) }));

  const report = {
    days, active, fresh, activeToday: daily[daily.length - 1]?.active || 0, daily,
    cameBack: rate(cameBack, cameBackOf),
    firstDay: { task: rate(firstDay(['add_manual', 'add_ai', 'in_accept']), newcomers.length), assist: rate(firstDay(['ask', ...CMD_KEYS]), newcomers.length) },
    cohorts, funnel, skipped: users(['ob_skip']), assist, features, connections, audience, problems,
  };
  report.readouts = readouts(report);
  return report;
}

/** The few things in the numbers that suggest doing something. Each one holds back until there are enough accounts to mean it. */
function readouts(r) {
  const out = [];
  if (r.active < MIN_ACCOUNTS) return [{ level: 'note', text: `Only ${r.active} active account${r.active === 1 ? '' : 's'} in this range. Read the counts, not the percentages, until there are at least ${MIN_ACCOUNTS}.` }];
  const say = (level, text) => out.push({ level, text });
  const back = pct(r.cameBack);
  if (r.cameBack.of >= MIN_ACCOUNTS) say(back < 40 ? 'watch' : 'good', `${r.cameBack.n} of ${r.cameBack.of} new accounts came back within a week (${back}%).`);
  if (r.funnel[0].of >= MIN_ACCOUNTS) {
    let worst = null;
    for (let i = 1; i < r.funnel.length; i++) {
      const prev = r.funnel[i - 1].n, lost = prev - r.funnel[i].n;
      if (prev && (!worst || lost / prev > worst.share)) worst = { share: lost / prev, label: r.funnel[i].label, kept: r.funnel[i].n, prev };
    }
    if (worst?.share >= 0.25) say('watch', `The guided start loses the most people before “${worst.label}”: ${worst.kept} of ${worst.prev} carry on.`);
  }
  if (r.assist.undone.of >= MIN_ACCOUNTS && pct(r.assist.undone) >= 20) say('watch', `${pct(r.assist.undone)}% of the changes Assist made were undone (${r.assist.undone.n} of ${r.assist.undone.of}).`);
  if (r.assist.tasksFixed.of >= MIN_ACCOUNTS && pct(r.assist.tasksFixed) >= 30) say('watch', `People rewrote ${pct(r.assist.tasksFixed)}% of the tasks Assist made lately.`);
  if (r.assist.failed.of >= 20 && pct(r.assist.failed) >= 5) say('watch', `${pct(r.assist.failed)}% of model calls failed.`);
  if (r.assist.limited) say('watch', `${r.assist.limited} account${r.assist.limited === 1 ? '' : 's'} hit the daily Assist limit.`);
  if (r.active >= 10) {
    const rare = r.features.filter((f) => f.n / f.of < 0.1).map((f) => f.label);
    if (rare.length) say('note', `Used by under 10% of accounts: ${rare.slice(0, 5).join(', ')}.`);
  }
  const broken = r.problems.filter((p) => p.accounts / r.active >= 0.2);
  for (const p of broken) say('watch', `${p.label} reached ${p.accounts} of ${r.active} accounts.`);
  if (!out.length) say('good', 'Nothing in this range needs a decision yet.');
  return out;
}
