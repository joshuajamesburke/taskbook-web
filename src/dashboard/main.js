/* ---------------------------------------------------------------
   dashboard/main.js — /metrics, the owner's view of usage counts.

   A page of its own rather than part of the app, and for the same
   reason as the landing page it must never import a store-backed
   module: loading one would run save() in the browser it is opened
   in. The Worker decides who may read the rows; this page only adds
   them up (report.js) and draws the answer.
   --------------------------------------------------------------- */
import { el } from '../util.js';
import { buildReport, buildVisitReport, pct, MIN_ACCOUNTS } from './report.js';

const host = document.getElementById('dash');
const RANGES = [7, 30, 90];
let rows = [], days = 30;

function message(title, body, link) {
  host.replaceChildren(el('section', { class: 'dash-msg' }, el('h1', { class: 'dash-title' }, title), el('p', {}, body),
    link ? el('a', { class: 'btn', href: link.href }, link.label) : null));
}

/* The app keeps the session fresh; this page only reads it, because refreshing here would use up the
   refresh token and sign the app out. */
function session() {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    const s = key && JSON.parse(localStorage.getItem(key));
    return s?.access_token ? s : null;
  } catch { return null; }
}

async function load() {
  const s = session();
  if (!s) return message('Sign in first', 'This page reads your Taskbook sign-in from this browser.', { href: '/app?signin', label: 'Sign in' });
  if (s.expires_at && s.expires_at * 1000 < Date.now()) return message('Your sign-in has expired', 'Open Taskbook once to renew it, then come back to this page.', { href: '/app', label: 'Open Taskbook' });
  message('Adding it up', 'Reading the usage counts.');
  const all = [];
  for (let offset = 0; ;) {
    let res, data;
    try {
      res = await fetch(`/api/metrics/rows?offset=${offset}`, { headers: { authorization: `Bearer ${s.access_token}` } });
      data = await res.json();
    } catch { return message('Couldn’t reach the server', 'Check the connection and reload.'); }
    if (res.status === 501) return message('Metrics aren’t switched on', 'The Worker has no METRICS_SALT secret yet, so nothing is being recorded.');
    if (res.status === 403) return message('Not this account', 'Only the accounts listed in METRICS_ADMINS can read this page.');
    if (!res.ok) return message('Couldn’t read the metrics', data?.error || `The server answered ${res.status}.`);
    all.push(...data.rows);
    if (!data.more) break;
    offset += data.rows.length;
  }
  rows = all;
  draw();
}

/* ------------------------------ pieces ------------------------------ */
const share = (r) => (r.of ? `${r.n} of ${r.of} · ${pct(r)}%` : 'none yet');
const tile = (label, value, sub) => el('div', { class: 'dash-tile' }, el('div', { class: 'dash-tile-k' }, label), el('div', { class: 'dash-tile-v' }, value), sub ? el('div', { class: 'dash-tile-s' }, sub) : null);
const rateTile = (label, r, sub) => tile(label, r.of ? `${pct(r)}%` : '–', r.of ? [`${r.n} of ${r.of}`, sub].filter(Boolean).join(' · ') : sub || 'none yet');
const section = (title, sub, ...body) => el('section', { class: 'dash-sec' }, el('h2', { class: 'dash-h' }, title), sub ? el('p', { class: 'dash-sub' }, sub) : null, ...body);
const tiles = (...t) => el('div', { class: 'dash-tiles' }, ...t);

/** Horizontal bars with the value at the tip: a funnel, or who uses what. `rates` draws each item's own share, for
    groups of different sizes (useful answers by kind), where one scale would make a small group's 50% look like nothing. */
function bars(items, value = share, { rates = false } = {}) {
  const max = Math.max(1, ...items.map((i) => i.of || i.n));
  return el('div', { class: 'dash-bars' }, ...items.map((i) => el('div', { class: 'dash-bar' },
    el('span', { class: 'dash-bar-l' }, i.label),
    el('span', { class: 'dash-bar-t' }, el('i', { style: { width: `${(rates ? (i.of ? i.n / i.of : 0) : i.n / max) * 100}%` } })),
    el('span', { class: 'dash-bar-v' }, value(i)))));
}

const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** One series per day ({day, n, text}): the section's title names it, and hover carries the exact values. */
function dailyChart(daily) {
  const max = Math.max(1, ...daily.map((d) => d.n));
  const tip = el('div', { class: 'dash-tip', hidden: true });
  const plot = el('div', { class: 'dash-plot' }, ...daily.map((d) => el('div', {
    class: 'dash-col', tabIndex: 0, 'aria-label': `${shortDay(d.day)}: ${d.text}`, dataset: { day: d.day },
  }, d.n ? el('i', { style: { height: `${(d.n / max) * 100}%` } }) : null)));
  const show = (node) => {
    const d = daily.find((x) => x.day === node?.dataset?.day);
    if (!d) { tip.hidden = true; return; }
    tip.replaceChildren(el('b', {}, shortDay(d.day)), el('span', {}, d.text));
    tip.hidden = false;
    const p = plot.getBoundingClientRect(), n = node.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(p.width - tip.offsetWidth, n.left - p.left + n.width / 2 - tip.offsetWidth / 2))}px`;
  };
  plot.addEventListener('pointerover', (e) => show(e.target.closest('.dash-col')));
  plot.addEventListener('pointerleave', () => { tip.hidden = true; });
  plot.addEventListener('focusin', (e) => show(e.target.closest('.dash-col')));
  plot.addEventListener('focusout', () => { tip.hidden = true; });
  return el('div', { class: 'dash-chart' },
    el('div', { class: 'dash-axis' }, el('span', {}, String(max)), el('span', {}, '0')),
    el('div', { class: 'dash-area' }, tip, plot,
      el('div', { class: 'dash-x' }, el('span', {}, shortDay(daily[0].day)), el('span', {}, shortDay(daily[daily.length - 1].day)))));
}

function tableOf(head, body) {
  return el('table', { class: 'dash-table' }, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))), el('tbody', {}, ...body));
}

function cohortTable(cohorts) {
  if (!cohorts.length) return el('p', { class: 'dash-empty' }, 'No accounts yet.');
  // one hue from paper to ink, kept light enough that the figure on top stays readable in both themes
  const cell = (r) => {
    if (!r) return el('td', { class: 'dash-blank' }, '');
    return el('td', { style: { background: `color-mix(in srgb,var(--ink-1) ${Math.round((pct(r) / 100) * 35)}%,transparent)` }, title: `${r.n} of ${r.of}` }, `${pct(r)}%`);
  };
  return el('div', { class: 'dash-scroll' }, tableOf(['First seen, week of', 'Accounts', 'Week 1', 'Week 2', 'Week 3', 'Week 4'],
    cohorts.map((c) => el('tr', {}, el('td', {}, shortDay(c.week)), el('td', { class: 'num' }, String(c.size)), ...c.weeks.map(cell)))));
}

/* The way in. Visitors are counted under a random id of their own, so the steps after "Created an account" come from
   the accounts made in the same range rather than from the same people, which the label says. */
function visitSection(v) {
  if (!v.visitors) {
    return section('From visit to user', null, el('p', { class: 'dash-empty' }, 'No visits counted in this range yet. Browsers that have signed in before aren’t counted as visitors, so try a private window.'));
  }
  const sourceRows = v.sources.map((s) => el('tr', {}, el('td', {}, s.label), el('td', { class: 'num' }, String(s.visitors)), el('td', { class: 'num' }, String(s.signups)),
    el('td', { class: 'num' }, s.visitors ? `${Math.round((s.signups / s.visitors) * 100)}%` : '–')));
  const refRows = v.refs.map((s) => el('tr', {}, el('td', {}, `?ref=${s.label}`), el('td', { class: 'num' }, String(s.visitors)), el('td', { class: 'num' }, String(s.signups)),
    el('td', { class: 'num' }, `${Math.round((s.signups / s.visitors) * 100)}%`)));
  const s = v.signup;
  return section('From visit to user', 'Browsers that hadn’t signed up, from their first look at the landing page to an account.',
    tiles(tile('Visitors', String(v.visitors), `${v.pageviews} page views`), rateTile('Created an account', v.converted),
      rateTile('Watched the demo to the end', v.demo, 'of those who saw the page'), rateTile('Came back without signing up', v.returning)),
    dailyChart(v.daily.map((d) => ({ day: d.day, n: d.visitors, text: `${d.visitors} visitor${d.visitors === 1 ? '' : 's'} · ${d.signups} signed up` }))),
    el('h3', { class: 'dash-h3' }, 'The funnel, as a share of everyone who visited'), bars(v.funnel),
    el('h3', { class: 'dash-h3' }, 'How far down the landing page they get'), bars(v.sections),
    el('h3', { class: 'dash-h3' }, 'Which button they pressed'), bars(v.buttons),
    el('h3', { class: 'dash-h3' }, 'Trying it before signing up'),
    v.trial.started ? bars(v.trial.steps) : el('p', { class: 'dash-empty' }, 'No trials in this range. Get started makes one once anonymous sign-ins are on in Supabase.'),
    v.trial.started || v.trial.failed ? el('p', { class: 'dash-empty' }, `Saved with Google ${v.trial.google} · with an email link ${v.trial.email} · ${v.trial.failed} trial${v.trial.failed === 1 ? '' : 's'} couldn’t start and got the sign-in screen`) : null,
    el('h3', { class: 'dash-h3' }, 'By the week they first visited'),
    el('div', { class: 'dash-scroll' }, tableOf(['Week of', 'Visitors', 'Pressed Get started', 'Started a trial', 'Signed up', 'Rate'],
      v.weeks.map((w) => el('tr', {}, el('td', {}, shortDay(w.week)), ...[w.visitors, w.pressed, w.trials, w.signups].map((n) => el('td', { class: 'num' }, String(n))),
        el('td', { class: 'num' }, w.visitors ? `${Math.round((w.signups / w.visitors) * 100)}%` : '–'))))),
    el('h3', { class: 'dash-h3' }, 'Where they came from, on their first visit'),
    el('div', { class: 'dash-scroll' }, tableOf(['Source', 'Visitors', 'Signed up', 'Rate'], sourceRows)),
    refRows.length ? el('div', { class: 'dash-scroll' }, tableOf(['Link tag', 'Visitors', 'Signed up', 'Rate'], refRows)) : el('p', { class: 'dash-empty' }, 'Add ?ref=something to a link you share (taskbook.me/?ref=class) and its visitors show up here on their own.'),
    el('div', { class: 'dash-cols' },
      el('div', {}, el('h3', { class: 'dash-h3' }, 'How they signed up'), bars([{ label: 'Google', n: s.google, of: s.google + s.email }, { label: 'Email link', n: s.email, of: s.google + s.email }],
        (x) => (x.of ? `${x.n} of ${x.of}` : 'none yet')),
      el('p', { class: 'dash-empty' }, `${s.linksAsked} email link${s.linksAsked === 1 ? '' : 's'} sent · ${s.errors} sign-in error${s.errors === 1 ? '' : 's'} · ${s.returning} sign-in${s.returning === 1 ? '' : 's'} to an existing account on a new browser`)),
      el('div', {}, el('h3', { class: 'dash-h3' }, 'When they signed up'), bars(s.timing)),
      ...[['Country', v.audience.country], ['Device', v.audience.device], ['Browser', v.audience.browser]].filter(([, items]) => items.length)
        .map(([t, items]) => el('div', {}, el('h3', { class: 'dash-h3' }, t), bars(items)))));
}

/* ------------------------------ the page ------------------------------ */
function draw() {
  const r = buildReport(rows, { days });
  const v = buildVisitReport(rows, { days }, r);
  const range = el('div', { class: 'seg' }, ...RANGES.map((d) => el('button', {
    type: 'button', class: d === days ? 'on' : '', 'aria-pressed': String(d === days), onClick: () => { days = d; draw(); },
  }, `${d} days`)));
  const head = el('header', { class: 'dash-head' }, el('h1', { class: 'dash-title' }, 'Metrics'), el('span', { class: 'grow' }), range);

  if (!rows.length) {
    host.replaceChildren(head, el('section', { class: 'dash-msg' }, el('h2', { class: 'dash-h' }, 'Nothing recorded yet'),
      el('p', {}, 'Your own account isn’t counted, so this fills in once someone else opens Taskbook.')));
    return;
  }
  const a = r.assist, g = r.engagement;
  const small = r.active < MIN_ACCOUNTS;
  host.replaceChildren(head,
    el('ul', { class: 'dash-reads' }, ...[...v.readouts, ...r.readouts].map((x) => el('li', { class: `read-${x.level}` }, x.text))),

    visitSection(v),

    section('Do people come back?', 'Accounts that opened Taskbook, by UTC day.',
      tiles(tile('Active in this range', String(r.active)), tile('Active today', String(r.activeToday)), tile('New in this range', String(r.fresh)),
        rateTile('Back within a week', r.cameBack),
        tile('Active minutes', g.minutes.toFixed(1), 'per account per day they open it'), tile('Tasks finished', g.done.toFixed(1), 'per account per day they open it'),
        rateTile('Loads under 1.5 seconds', g.loadFast), rateTile('New accounts that used Assist', r.newAssist),
        tile('Still on a trial', String(r.trials), 'of the active accounts, not yet saved')),
      dailyChart(r.daily.map((d) => ({ day: d.day, n: d.active, text: `${d.active} active · ${d.fresh} new` }))),
      el('details', { class: 'dash-more' }, el('summary', {}, 'As a table'), el('div', { class: 'dash-scroll tall' },
        tableOf(['Day', 'Active', 'New'], [...r.daily].reverse().map((d) => el('tr', {}, el('td', {}, shortDay(d.day)), el('td', { class: 'num' }, String(d.active)), el('td', { class: 'num' }, String(d.fresh))))))),
      el('h3', { class: 'dash-h3' }, 'Returning, by the week they first appeared'), cohortTable(r.cohorts)),

    section('Do new accounts get to the good part?', null,
      tiles(rateTile('Added a task on day one', r.firstDay.task), rateTile('Used Assist on day one', r.firstDay.assist), tile('Skipped the guided start', String(r.skipped)),
        rateTile('Stayed when asked “skip Assist?”', r.skipSaved), tile('Hid the Assist tour', String(r.tour.hid))),
      el('h3', { class: 'dash-h3' }, 'The guided start'), r.funnel[0].of ? bars(r.funnel) : el('p', { class: 'dash-empty' }, 'No one has started it in this range.'),
      el('h3', { class: 'dash-h3' }, 'The Assist tour after it'), r.tour.steps[0].of ? bars(r.tour.steps) : el('p', { class: 'dash-empty' }, 'No one has started it in this range.')),

    section('Is Assist earning its place?', 'The pitch, measured: do people use it, keep what it does, and finish what it makes?',
      tiles(rateTile('Accounts using Assist', a.users), rateTile('Changes undone', a.undone, 'lower is better'), rateTile('Assist’s tasks finished', a.tasksDone, 'last 30 days'), rateTile('Assist’s tasks rewritten', a.tasksFixed, 'lower is better'),
        rateTile('Question cards answered', a.answered), rateTile('Asked instead of guessing', a.unsure), rateTile('Answered with a file', a.fileAnswers),
        tile('Files dropped on Assist', String(a.dropped)), rateTile('Model calls that failed', a.failed), rateTile('Answers in under 4 seconds', g.aiFast), tile('Taskbook model calls', a.sharedPerAccountDay.toFixed(1), 'per account per active day, of 25'), tile('Accounts that hit the limit', String(a.limited))),
      el('h3', { class: 'dash-h3' }, 'Commands, by accounts using each'), bars(a.commandUse, (c) => (c.of ? `${c.n} of ${c.of} · ${c.uses} runs` : 'none yet')),
      el('h3', { class: 'dash-h3' }, 'Answers rated useful, least useful first'),
      r.useful.kinds.length ? bars(r.useful.kinds, (k) => `${k.n} of ${k.of} useful · ${pct(k)}%`, { rates: true }) : el('p', { class: 'dash-empty' }, 'No answers rated yet. “Useful?” shows under Assist’s latest answer.'),
      r.useful.why.some((w) => w.n) ? el('h3', { class: 'dash-h3' }, 'Why an answer wasn’t useful') : null,
      r.useful.why.some((w) => w.n) ? bars(r.useful.why.map((w) => ({ ...w, of: r.useful.why.reduce((s, x) => s + x.n, 0) })), (w) => `${w.n} · ${pct(w)}%`) : null),

    section('Would they recommend it?', 'Asked once per account, on its third day of use: how likely are you to recommend Taskbook to a friend, 0 to 10.',
      r.nps.answers ? tiles(tile('Would-recommend score', `${r.nps.score > 0 ? '+' : ''}${r.nps.score}`, `from ${r.nps.answers} answer${r.nps.answers === 1 ? '' : 's'}, on a scale of −100 to 100`),
        rateTile('Would recommend (9 or 10)', r.nps.promoters), rateTile('Lukewarm (7 or 8)', r.nps.passives), rateTile('Wouldn’t (0 to 6)', r.nps.detractors))
        : el('p', { class: 'dash-empty' }, `No answers yet${r.nps.dismissed ? `, and ${r.nps.dismissed} declined` : ''}. It is asked on an account’s third day of use.`),
      r.nps.answers ? bars(r.nps.dist.map((n, i) => ({ label: String(i), n, of: r.nps.answers })), (x) => `${x.n} · ${pct(x)}%`) : null,
      r.nps.answers && r.nps.dismissed ? el('p', { class: 'dash-empty' }, `${r.nps.dismissed} declined to answer.`) : null),

    section('What should be built, or cut?', 'Accounts that used each at least once in this range.', bars(r.features),
      el('h3', { class: 'dash-h3' }, 'Connected'), bars(r.connections)),

    section('Is anything broken?', null, tableOf(['Problem', 'Times', 'Accounts'],
      r.problems.map((p) => el('tr', {}, el('td', {}, p.label), el('td', { class: 'num' }, String(p.times)), el('td', { class: 'num' }, String(p.accounts))))),
      r.connecting.length ? el('h3', { class: 'dash-h3' }, 'Connecting a service, attempts that worked') : null,
      r.connecting.length ? bars(r.connecting, (c) => `${c.n} of ${c.of} · ${pct(c)}%`, { rates: true }) : null),

    section('Who is using it?', small ? `With ${r.active} active account${r.active === 1 ? '' : 's'}, treat these as a list of people rather than shares.` : null,
      el('div', { class: 'dash-cols' }, ...[['What they said it’s for', r.audience.uses], ['Device', r.audience.device], ['Browser', r.audience.browser], ['Assistant engine', r.audience.engine], ['Open tasks', r.audience.tasks]]
        .filter(([, items]) => items.length).map(([t, items]) => el('div', {}, el('h3', { class: 'dash-h3' }, t), bars(items))))));
}

load();
