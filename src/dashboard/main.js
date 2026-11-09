/* ---------------------------------------------------------------
   dashboard/main.js — /metrics, the owner's view of usage counts.

   A page of its own rather than part of the app, and for the same
   reason as the landing page it must never import a store-backed
   module: loading one would run save() in the browser it is opened
   in. The Worker decides who may read the rows; this page only adds
   them up (report.js) and draws the answer.
   --------------------------------------------------------------- */
import { el } from '../util.js';
import { buildReport, pct, MIN_ACCOUNTS } from './report.js';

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

/** Horizontal bars with the value at the tip: a funnel, or who uses what. */
function bars(items, value = share) {
  const max = Math.max(1, ...items.map((i) => i.of || i.n));
  return el('div', { class: 'dash-bars' }, ...items.map((i) => el('div', { class: 'dash-bar' },
    el('span', { class: 'dash-bar-l' }, i.label),
    el('span', { class: 'dash-bar-t' }, el('i', { style: { width: `${(i.n / max) * 100}%` } })),
    el('span', { class: 'dash-bar-v' }, value(i)))));
}

const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Active accounts per day: one series, so the title names it and hover carries the exact values. */
function dailyChart(daily) {
  const max = Math.max(1, ...daily.map((d) => d.active));
  const tip = el('div', { class: 'dash-tip', hidden: true });
  const plot = el('div', { class: 'dash-plot' }, ...daily.map((d) => el('div', {
    class: 'dash-col', tabIndex: 0, 'aria-label': `${shortDay(d.day)}: ${d.active} active, ${d.fresh} new`, dataset: { day: d.day },
  }, d.active ? el('i', { style: { height: `${(d.active / max) * 100}%` } }) : null)));
  const show = (node) => {
    const d = daily.find((x) => x.day === node?.dataset?.day);
    if (!d) { tip.hidden = true; return; }
    tip.replaceChildren(el('b', {}, shortDay(d.day)), el('span', {}, `${d.active} active · ${d.fresh} new`));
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

/* ------------------------------ the page ------------------------------ */
function draw() {
  const r = buildReport(rows, { days });
  const range = el('div', { class: 'seg' }, ...RANGES.map((d) => el('button', {
    type: 'button', class: d === days ? 'on' : '', 'aria-pressed': String(d === days), onClick: () => { days = d; draw(); },
  }, `${d} days`)));
  const head = el('header', { class: 'dash-head' }, el('h1', { class: 'dash-title' }, 'Metrics'), el('span', { class: 'grow' }), range);

  if (!rows.length) {
    host.replaceChildren(head, el('section', { class: 'dash-msg' }, el('h2', { class: 'dash-h' }, 'Nothing recorded yet'),
      el('p', {}, 'Your own account isn’t counted, so this fills in once someone else opens Taskbook.')));
    return;
  }
  const a = r.assist;
  const small = r.active < MIN_ACCOUNTS;
  host.replaceChildren(head,
    el('ul', { class: 'dash-reads' }, ...r.readouts.map((x) => el('li', { class: `read-${x.level}` }, x.text))),

    section('Do people come back?', 'Accounts that opened Taskbook, by UTC day.',
      tiles(tile('Active in this range', String(r.active)), tile('Active today', String(r.activeToday)), tile('New in this range', String(r.fresh)),
        rateTile('Back within a week', r.cameBack)),
      dailyChart(r.daily),
      el('details', { class: 'dash-more' }, el('summary', {}, 'As a table'), el('div', { class: 'dash-scroll tall' },
        tableOf(['Day', 'Active', 'New'], [...r.daily].reverse().map((d) => el('tr', {}, el('td', {}, shortDay(d.day)), el('td', { class: 'num' }, String(d.active)), el('td', { class: 'num' }, String(d.fresh))))))),
      el('h3', { class: 'dash-h3' }, 'Returning, by the week they first appeared'), cohortTable(r.cohorts)),

    section('Do new accounts get to the good part?', null,
      tiles(rateTile('Added a task on day one', r.firstDay.task), rateTile('Used Assist on day one', r.firstDay.assist), tile('Skipped the guided start', String(r.skipped))),
      el('h3', { class: 'dash-h3' }, 'The guided start'), r.funnel[0].of ? bars(r.funnel) : el('p', { class: 'dash-empty' }, 'No one has started it in this range.')),

    section('Is Assist earning its place?', 'The pitch, measured: do people use it, keep what it does, and finish what it makes?',
      tiles(rateTile('Accounts using Assist', a.users), rateTile('Changes undone', a.undone, 'lower is better'), rateTile('Assist’s tasks finished', a.tasksDone, 'last 30 days'), rateTile('Assist’s tasks rewritten', a.tasksFixed, 'lower is better'),
        rateTile('Question cards answered', a.answered), rateTile('Model calls that failed', a.failed), tile('Taskbook model calls', a.sharedPerAccountDay.toFixed(1), 'per account per active day, of 25'), tile('Accounts that hit the limit', String(a.limited))),
      el('h3', { class: 'dash-h3' }, 'Commands, by accounts using each'), bars(a.commandUse, (c) => (c.of ? `${c.n} of ${c.of} · ${c.uses} runs` : 'none yet'))),

    section('What should be built, or cut?', 'Accounts that used each at least once in this range.', bars(r.features),
      el('h3', { class: 'dash-h3' }, 'Connected'), bars(r.connections)),

    section('Is anything broken?', null, tableOf(['Problem', 'Times', 'Accounts'],
      r.problems.map((p) => el('tr', {}, el('td', {}, p.label), el('td', { class: 'num' }, String(p.times)), el('td', { class: 'num' }, String(p.accounts)))))),

    section('Who is using it?', small ? `With ${r.active} active account${r.active === 1 ? '' : 's'}, treat these as a list of people rather than shares.` : null,
      el('div', { class: 'dash-cols' }, ...[['What they said it’s for', r.audience.uses], ['Device', r.audience.device], ['Browser', r.audience.browser], ['Assistant engine', r.audience.engine], ['Open tasks', r.audience.tasks]]
        .filter(([, items]) => items.length).map(([t, items]) => el('div', {}, el('h3', { class: 'dash-h3' }, t), bars(items))))));
}

load();
