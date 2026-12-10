/* ---------------------------------------------------------------
   dashboard/report.js — turns the daily rows into answers to the
   questions worth deciding on: do people come back, does the guided
   start work, is Assist earning its place, what to build or cut, and
   what is broken. No DOM and no store, so it can be run on its own.

   Dates are UTC day numbers, as the rows are. A rate carries its
   count ({n, of}), because with few accounts "60%" hides that it is
   three people. Rows whose code starts "v." are visitors who haven't
   signed up (visit.js); buildVisitReport reads those, buildReport the
   accounts, and the two are never joined person to person.
   --------------------------------------------------------------- */
const dayN = (d) => Date.parse(`${d}T00:00:00Z`) / 864e5;
const dayS = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const COMMANDS = [['cmd_brief', '/brief'], ['cmd_breakdown', '/breakdown'], ['cmd_review', '/review'], ['cmd_timeblock', '/timeblock'], ['cmd_extract', '/extract'], ['cmd_week', '/week']];
const CMD_KEYS = COMMANDS.map(([k]) => k);
const FUNNEL = [
  ['ob_start', 'Started'], ['ob_step_2', 'Reached hours'], ['ob_step_3', 'Reached connections'],
  ['ob_step_4', 'Reached the brain dump'], ['ob_dump', 'Wrote a brain dump'], ['ob_planned', 'Added Assist’s plan'],
];
const TOUR = [
  ['tour_start', 'Started'], ['tour_ask', 'Changed something in their own words'], ['tour_breakdown', 'Broke a task into steps'],
  ['tour_timeblock', 'Planned their week'], ['tour_review', 'Reviewed a plan'], ['tour_brief', 'Got a brief'],
  ['tour_remember', 'Taught it how they work'], ['tour_done', 'Finished the tour'],
];
const FEATURES = [
  [['ask', ...CMD_KEYS], 'Assist, any use'], [['ask'], 'Assist, in their own words'], [CMD_KEYS, 'Assist, / commands'],
  [['ask_voice', 'voice_quick'], 'Voice'], [['add_manual'], 'Adding tasks by hand'], [['drag'], 'Dragging tasks'],
  [['view_today'], 'Today'], [['view_upcoming'], 'Upcoming'], [['view_inbox'], 'Inbox'], [['view_project'], 'Projects'],
  [['view_planner'], 'Planner'], [['view_stats'], 'Insights'], [['view_completed'], 'Completed'], [['view_filter'], 'Saved filters'],
  [['view_label'], 'Labels'], [['view_incoming'], 'Incoming'], [['layout_board'], 'Switched to board'], [['layout_calendar'], 'Switched to calendar'],
  [['fix_applied'], 'One-click plan fixes'], [['quickadd_open'], 'Quick add'], [['cmdk_open'], 'Search (⌘K)'],
  [['shortcut'], 'Keyboard shortcuts'], [['undo'], 'Undo'], [['detail_open'], 'Opening a task'], [['checkin_answered'], 'Time check-ins'],
];
const isVisit = (r) => r.pid.startsWith('v.');
const SERVICES = [['gcal', 'Google Calendar'], ['canvas', 'Canvas'], ['gmail', 'Gmail'], ['todoist', 'Todoist']];
/* Below this a percentage is mostly noise, so the readouts say so rather than reach for a conclusion. */
export const MIN_ACCOUNTS = 5;

export const pct = (r) => (r && r.of ? Math.round((r.n / r.of) * 100) : null);
const rate = (n, of) => ({ n, of });

export function buildReport(allRows, { days = 30, today = new Date().toISOString().slice(0, 10) } = {}) {
  const rows = allRows.filter((r) => !isVisit(r));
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
  const newPids = [...first.entries()].filter(([, n]) => n >= from && n <= end).map(([pid]) => pid);
  const newAssist = newPids.filter((pid) => { const a = accounts.get(pid); return a && ['ask', ...CMD_KEYS].some((k) => a.counts[k] > 0); }).length;

  const funnelBase = users(['ob_start']);
  const funnel = FUNNEL.map(([k, label]) => ({ label, n: users([k]), of: funnelBase }));
  const tourBase = users(['tour_start']);
  const tour = { steps: TOUR.map(([k, label]) => ({ label, n: users([k]), of: tourBase })), hid: users(['tour_hide']) };
  // asked "are you sure?" on the way out of the guided start before Assist planned anything, and stayed
  const skipSaved = rate(users(['ob_skip_back']), users(['ob_skip_asked']));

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
    // of the question cards, how many were Assist holding tasks it would have guessed at, and answers that were a file
    unsure: rate(total('ask_unsure'), total('ask_questions')), fileAnswers: rate(total('q_file'), total('q_answered')),
    dropped: total('ask_drop'),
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
    ['Slow loads, over 4 seconds', 'load_slow'], ['Slow Assist answers, over 10 seconds', 'ai_slow'],
    ...SERVICES.map(([k, label]) => [`${label} failed to connect`, `conn_${k}_fail`]),
  ].map(([label, k]) => ({ label, times: total(k), accounts: users([k]) }));
  const speed = (keys) => { const all = keys.reduce((s, k) => s + total(k), 0); return rate(total(keys[0]), all); };
  const connecting = SERVICES.map(([k, label]) => ({ label, n: total(`conn_${k}`), of: total(`conn_${k}`) + total(`conn_${k}_fail`) })).filter((c) => c.of);

  // the recommend question: each account answers it once, so the totals are the answers
  const dist = Array.from({ length: 11 }, (_, n) => total(`nps_${n}`));
  const answers = dist.reduce((s, x) => s + x, 0);
  const promoters = dist[9] + dist[10], detractors = dist.slice(0, 7).reduce((s, x) => s + x, 0);
  const nps = {
    answers, dismissed: total('nps_dismissed'), dist,
    score: answers ? Math.round(((promoters - detractors) / answers) * 100) : null,
    promoters: rate(promoters, answers), passives: rate(dist[7] + dist[8], answers), detractors: rate(detractors, answers),
  };
  const RATED = [['ask', 'In their own words'], ...COMMANDS.map(([k, label]) => [k.slice(4), label])];
  const kinds = RATED.map(([k, label]) => ({ label, kind: k, n: total(`fb_up_${k}`), of: total(`fb_up_${k}`) + total(`fb_down_${k}`) }));
  const useful = {
    overall: rate(kinds.reduce((s, k) => s + k.n, 0), kinds.reduce((s, k) => s + k.of, 0)),
    kinds: kinds.filter((k) => k.of).sort((a, b) => a.n / a.of - b.n / b.of),
    why: [['wrong', 'It got something wrong'], ['missed', 'It didn’t do what I asked'], ['slow', 'It was too slow'], ['other', 'Something else']]
      .map(([k, label]) => ({ label, n: total(`fb_why_${k}`) })),
  };

  const report = {
    days, active, fresh, activeToday: daily[daily.length - 1]?.active || 0, daily, nps, useful,
    cameBack: rate(cameBack, cameBackOf),
    firstDay: { task: rate(firstDay(['add_manual', 'add_ai', 'in_accept']), newcomers.length), assist: rate(firstDay(['ask', ...CMD_KEYS]), newcomers.length) },
    cohorts, funnel, skipped: users(['ob_skip']), skipSaved, tour, assist, features, connections, audience, problems, connecting,
    // accounts still on a trial (Get started, not yet saved): they count as accounts everywhere, so say how many there are
    trials: list.filter((a) => a.snapshot.trial).length,
    newAssist: rate(newAssist, newPids.length),
    engagement: {
      minutes: accountDays ? total('active_min') / accountDays : 0,
      done: accountDays ? total('task_done') / accountDays : 0,
      loadFast: speed(['load_fast', 'load_ok', 'load_slow']), aiFast: speed(['ai_fast', 'ai_ok', 'ai_slow']),
    },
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
  if (r.useful.overall.of >= MIN_ACCOUNTS) {
    say(pct(r.useful.overall) < 70 ? 'watch' : 'good', `${pct(r.useful.overall)}% of the Assist answers people rated were useful (${r.useful.overall.n} of ${r.useful.overall.of}).`);
    const weakest = r.useful.kinds.find((k) => k.of >= 3 && k.n / k.of < 0.6);
    if (weakest) say('watch', `The least useful: ${weakest.label.toLowerCase()}, ${weakest.n} of ${weakest.of}.`);
  }
  if (r.nps.answers >= MIN_ACCOUNTS) say(r.nps.score < 0 ? 'watch' : 'good', `The would-recommend score is ${r.nps.score > 0 ? '+' : ''}${r.nps.score}, from ${r.nps.answers} answers.`);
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

/* ------------------------------ the way in ------------------------------ */
const CTA = ['lp_cta_top', 'lp_signin_top', 'lp_cta_hero', 'lp_cta_end'];
const SECTIONS = [['lp_sec_plan', 'Plan your week'], ['lp_sec_undo', 'Undo'], ['lp_sec_quick_add', 'Quick add'], ['lp_sec_views', 'List'],
  ['lp_sec_board', 'Board'], ['lp_sec_calendar', 'Calendar'], ['lp_sec_sync', 'Sync'], ['lp_sec_features', 'Features'],
  ['lp_sec_privacy', 'Privacy'], ['lp_sec_faq', 'Questions'], ['lp_sec_start', 'The end of the page']];
const SOURCE_PHRASE = { direct: 'direct visits', search: 'search engines', social: 'social media', school: 'school sites', link: 'other websites' };
const SOURCES = { direct: 'Typed it in, or a link with no referrer', search: 'A search engine', social: 'Social media', school: 'A school site (Canvas, Classroom…)', link: 'Another website' };

/** Visitors who hadn't signed up yet: how far they got, where they came from, and how many made an account. `acct`
    is buildReport's answer for the same range, which carries on the funnel once they have an account. */
export function buildVisitReport(allRows, { days = 30, today = new Date().toISOString().slice(0, 10) } = {}, acct = null) {
  const end = dayN(today), from = end - days + 1;
  const byVid = new Map();
  for (const r of allRows) {
    if (!isVisit(r)) continue;
    const n = dayN(r.day);
    if (n < from || n > end) continue;
    const a = byVid.get(r.pid) || { counts: {}, snapshot: {}, last: -Infinity, days: new Set() };
    a.days.add(n);
    for (const [k, v] of Object.entries(r.counts || {})) a.counts[k] = (a.counts[k] || 0) + v;
    if (n > a.last) { a.last = n; a.snapshot = { ...a.snapshot, ...r.snapshot }; }
    byVid.set(r.pid, a);
  }
  // a row holding nothing but a returning sign-in is an existing user's browser, not a visitor
  const list = [...byVid.values()].filter((a) => Object.keys(a.counts).some((k) => k !== 'signin_returning'));
  const visitors = list.length;
  const has = (keys, among = list) => among.filter((a) => keys.some((k) => a.counts[k] > 0)).length;
  const total = (k) => list.reduce((s, a) => s + (a.counts[k] || 0), 0);
  const viewers = has(['lp_view']);
  const signups = has(['signup']);

  const daily = [];
  for (let n = from; n <= end; n++) {
    let on = 0, joined = 0;
    for (const r of allRows) if (isVisit(r) && dayN(r.day) === n && Object.keys(r.counts || {}).some((k) => k !== 'signin_returning')) { on++; if (r.counts?.signup) joined++; }
    daily.push({ day: dayS(n), visitors: on, signups: joined });
  }

  const funnel = [
    { label: 'Visited', n: visitors },
    { label: 'Saw the landing page', n: viewers },
    { label: 'Stayed 15 seconds', n: has(['lp_engaged']) },
    { label: 'Pressed Get started or Sign in', n: has(CTA) },
    // Get started makes a trial rather than showing the sign-in screen, so either is the step after pressing it
    { label: 'Started a trial or reached sign-in', n: has(['trial_start', 'gate_view']) },
    { label: 'Created an account', n: signups },
  ].map((s) => ({ ...s, of: visitors }));
  if (acct) funnel.push({ label: 'Used Assist (new accounts)', n: acct.newAssist.n, of: visitors, accounts: true });

  const group = (key, labels) => {
    const m = new Map();
    for (const a of list) {
      const k = a.snapshot[key];
      if (!k) continue;
      const g = m.get(k) || { visitors: 0, signups: 0 };
      g.visitors++; if (a.counts.signup > 0) g.signups++;
      m.set(k, g);
    }
    return [...m.entries()].map(([k, g]) => ({ key: k, label: labels ? labels[k] || k : k, ...g })).sort((a, b) => b.visitors - a.visitors);
  };
  const share = (key, labels) => group(key, labels).map((g) => ({ label: g.label, n: g.visitors, of: visitors }));
  const viewing = list.filter((a) => a.counts.lp_view > 0);

  // the before and after of a change to the way in: each visitor under the week (Monday, UTC) they first appeared
  const weekOf = (n) => n - ((new Date(n * 864e5).getUTCDay() + 6) % 7);
  const weekly = new Map();
  for (const a of list) {
    const w = weekOf(Math.min(...a.days));
    const g = weekly.get(w) || { visitors: 0, pressed: 0, trials: 0, signups: 0 };
    g.visitors++;
    if (CTA.some((k) => k !== 'lp_signin_top' && a.counts[k] > 0)) g.pressed++;
    if (a.counts.trial_start > 0) g.trials++;
    if (a.counts.signup > 0) g.signups++;
    weekly.set(w, g);
  }
  const trials = has(['trial_start']);

  const report = {
    days, visitors, viewers, signups, pageviews: total('lp_view'), daily,
    weeks: [...weekly.entries()].sort((a, b) => b[0] - a[0]).map(([w, g]) => ({ week: dayS(w), ...g })),
    // trying it before signing up: of the visitors who started a trial, how far they got
    trial: {
      started: trials, failed: total('trial_fail'), google: total('save_google'), email: total('save_email'),
      steps: [['trial_start', 'Started a trial'], ['trial_planned', 'Assist planned a week in it'], ['save_shown', 'Were offered a save'],
        ['trial_saved', 'Saved it to an account']].map(([k, label]) => ({ label, n: has([k]), of: trials })),
    },
    returning: rate(list.filter((a) => a.days.size > 1 && !(a.counts.signup > 0)).length, visitors),
    converted: rate(signups, visitors),
    funnel,
    sections: SECTIONS.map(([k, label]) => ({ label, n: has([k], viewing), of: viewers })),
    demo: rate(has(['lp_hero_done'], viewing), viewers),
    buttons: [['lp_cta_hero', 'Get started, under the headline'], ['lp_watch', 'See it work'], ['lp_cta_top', 'Get started, top bar'],
      ['lp_signin_top', 'Sign in, top bar'], ['lp_cta_end', 'Get started, end of the page']].map(([k, label]) => ({ label, n: has([k], viewing), of: viewers })),
    sources: group('source', SOURCES), refs: group('ref').slice(0, 12),
    signup: {
      google: total('signup_google'), email: total('signup_email'), returning: total('signin_returning'),
      linksAsked: total('gate_email'), errors: total('gate_error'),
      timing: [['signup_day0', 'The day they first visited'], ['signup_week', 'Within a week'], ['signup_later', 'Later than that']].map(([k, label]) => ({ label, n: total(k), of: signups })),
    },
    audience: {
      device: share('device', { computer: 'Computer', phone: 'Phone', tablet: 'Tablet' }),
      browser: share('browser', { chrome: 'Chrome', safari: 'Safari', edge: 'Edge', firefox: 'Firefox', other: 'Other' }),
      country: share('country').slice(0, 8),
    },
  };
  report.readouts = visitReadouts(report);
  return report;
}

function visitReadouts(v) {
  if (v.visitors < MIN_ACCOUNTS) return v.visitors ? [{ level: 'note', text: `${v.visitors} visitor${v.visitors === 1 ? '' : 's'} so far: too few for the funnel to mean much yet.` }] : [];
  const out = [];
  out.push({ level: pct(v.converted) < 10 ? 'watch' : 'good', text: `${v.signups} of ${v.visitors} visitors created an account (${pct(v.converted)}%).` });
  const t = v.trial, kept = t.steps[3].n;
  if (t.started) out.push({ level: t.started < MIN_ACCOUNTS ? 'note' : kept / t.started < 0.2 ? 'watch' : 'good', text: `${kept} of ${t.started} trial${t.started === 1 ? '' : 's'} ${kept === 1 ? 'was' : 'were'} saved to an account.` });
  // only the steps the same visitors took: the last is the new accounts', a different group
  const steps = v.funnel.filter((x) => !x.accounts);
  let worst = null;
  for (let i = 2; i < steps.length; i++) {
    const prev = steps[i - 1].n, lost = prev - steps[i].n;
    if (prev >= MIN_ACCOUNTS && (!worst || lost / prev > worst.share)) worst = { share: lost / prev, label: steps[i].label, kept: steps[i].n, prev };
  }
  if (worst?.share >= 0.4) out.push({ level: 'watch', text: `The biggest drop on the way in is before “${worst.label}”: ${worst.kept} of ${worst.prev} carry on.` });
  const half = v.sections.find((s) => s.of >= MIN_ACCOUNTS && s.n / s.of < 0.5);
  if (half) out.push({ level: 'note', text: `Fewer than half of visitors scroll as far as the ${half.label} section.` });
  const best = v.sources.filter((s) => s.visitors >= MIN_ACCOUNTS).sort((a, b) => b.signups / b.visitors - a.signups / a.visitors)[0];
  if (best?.signups) out.push({ level: 'good', text: `Visitors from ${SOURCE_PHRASE[best.key] || best.label} sign up most often: ${best.signups} of ${best.visitors}.` });
  return out;
}
