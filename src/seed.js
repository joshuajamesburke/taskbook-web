/* ---------------------------------------------------------------
   seed.js — what a new account starts with, and the demo dataset.
   A new account gets an empty Inbox and nothing else. The demo is no
   longer loaded for anyone: it is kept because the landing page's
   figures were taken from it, and `taskbook.demo()` in the console
   loads it into a browser with nothing to lose; `taskbook.clear()`
   empties it again, back to the Inbox. It is deliberately
   imperfect: the launch project contains real planning flaws and
   rhetorical tells so the review engine has something genuine to find.
   --------------------------------------------------------------- */
import { state, addProject, addSection, addTask, addLabel, addFilter, applyPersisted, snapshot, save, emit } from './store.js';
import { today, addDays, uid } from './util.js';

/** A new account: just the Inbox. */
export function blank() {
  addProject({ name: 'Inbox', color: 'sky', inbox: true, order: -1 });
  state.ui.view = { type: 'today' };
}

/* Both swap out the work and nothing else: settings (keys, connections, working hours), Assist's memory, the
   conversations and what Incoming has already read or been told to skip are the user's, not the workspace's. Each is one undoable step, and a signed-in browser
   uploads the result, so the account's copy changes with it. */
const keepTheRest = () => applyPersisted({ settings: state.settings, memory: state.memory, chat: state.chat, incoming: state.incoming });

/** Replace the tasks, projects, labels and filters with the demo. */
export function demo() {
  snapshot('load the demo');
  keepTheRest();
  seed();
  save(); emit();
  return 'Demo loaded. ⌘Z (Ctrl+Z) puts your own tasks back.';
}

/** Empty the workspace back to a new account's Inbox. */
export function clearAll() {
  snapshot('clear all tasks');
  keepTheRest();
  state.ui.selectedTask = null;
  blank();
  save(); emit();
  return 'Cleared: an empty Inbox, as a new account starts. ⌘Z (Ctrl+Z) undoes it.';
}

export function seed() {
  const T = today();
  const d = (n) => addDays(T, n);

  /* ----------------------------- projects ----------------------------- */
  const inbox = addProject({ name: 'Inbox', color: 'sky', inbox: true, order: -1 });
  const work = addProject({ name: 'Work', color: 'indigo', favorite: true });
  const launch = addProject({
    name: 'Atlas Launch', color: 'tomato', parentId: work.id, favorite: true, view: 'board',
    deadline: d(12),
    goal: "Ship the new onboarding flow by the 30th. Everyone in the industry is moving to AI-first onboarding and we've already invested three months, so we can't waste that work. Either we ship on time or the quarter is lost. We just need to wire up the new screens to the existing backend — it's basically done. This will definitely improve engagement.",
  });
  const report = addProject({ name: 'Q3 Report', color: 'amber', parentId: work.id, deadline: d(6) });
  const personal = addProject({ name: 'Personal', color: 'green', favorite: true });
  const home = addProject({ name: 'Home', color: 'mocha', parentId: personal.id });
  const learn = addProject({ name: 'Learning', color: 'violet', parentId: personal.id, goal: 'Get comfortable enough with Rust to build and ship a small CLI tool without constant reference to docs.' });
  const someday = addProject({ name: 'Someday', color: 'charcoal' });

  /* ------------------------------ labels ------------------------------ */
  ['deep', 'quick', 'waiting', 'errand', 'email', 'review'].forEach((n, i) =>
    addLabel(n, ['violet', 'lime', 'amber', 'teal', 'sky', 'pink'][i]));

  /* ------------------------------ sections ---------------------------- */
  const sBacklog = addSection(launch.id, 'Backlog');
  const sProgress = addSection(launch.id, 'In progress');
  const sReview = addSection(launch.id, 'Review');
  addSection(report.id, 'Data');
  addSection(report.id, 'Writing');

  /* ------------------------------- tasks ------------------------------ */
  const t = (data) => addTask(data, { silent: true });

  // --- Atlas Launch: contains the flaws on purpose -------------------
  const api = t({
    projectId: launch.id, sectionId: sProgress.id, content: 'Finish the onboarding API endpoints',
    description: 'Signup, verify, profile. Should only take a day or two.',
    priority: 1, duration: 420, due: { date: d(2) }, labels: ['deep'], energy: 'deep',
  });
  const screens = t({
    projectId: launch.id, sectionId: sProgress.id, content: 'Build all the onboarding screens',
    description: 'Wire up every screen to the new endpoints. We just need to hook them up to what the API returns.',
    priority: 1, duration: 600, due: { date: d(3) }, labels: ['deep'], energy: 'deep', dependsOn: [api.id],
  });
  const copy = t({
    projectId: launch.id, sectionId: sBacklog.id, content: 'Write onboarding copy',
    priority: 2, duration: 180, due: { date: d(3) }, labels: ['deep'],
  });
  const migrate = t({
    projectId: launch.id, sectionId: sBacklog.id, content: 'Migrate existing users to the new flow',
    description: "Obviously we need everyone on the new flow before launch. It's just a data migration.",
    priority: 1, duration: 480, due: { date: d(3) }, dependsOn: [api.id], energy: 'deep',
  });
  t({
    projectId: launch.id, sectionId: sBacklog.id, content: 'Improve the signup conversion rate',
    priority: 1, due: { date: d(3) }, labels: ['deep'],
  });
  t({ projectId: launch.id, sectionId: sBacklog.id, content: 'Polish the empty states', priority: 2, due: { date: d(3) } });
  t({
    projectId: launch.id, sectionId: sReview.id, content: 'Launch announcement blog post',
    priority: 2, duration: 150, due: { date: d(11) }, dependsOn: [screens.id], labels: ['deep'],
  });
  t({
    projectId: launch.id, sectionId: sReview.id, content: 'Ship it', priority: 1, due: { date: d(12) },
    deadline: d(12), dependsOn: [screens.id, migrate.id], duration: 60,
  });
  t({
    projectId: launch.id, sectionId: sBacklog.id, content: 'Set up analytics dashboard',
    description: 'Since we added the progress bar last quarter, activation went up 12%, so instrumentation is what drives activation.',
    priority: 3, duration: 120, labels: ['quick'],
  });
  t({ projectId: launch.id, sectionId: sBacklog.id, content: 'Build the onboarding screens', priority: 3, duration: 90 }); // near-duplicate
  t({
    projectId: launch.id, sectionId: sBacklog.id, content: 'Chase legal on the ToS update',
    priority: 2, due: { date: d(-2) }, labels: ['waiting', 'email'], duration: 15,
  });
  t({ projectId: launch.id, sectionId: sBacklog.id, content: 'Think about pricing', priority: 3 });

  // --- Q3 report ------------------------------------------------------
  const pull = t({
    projectId: report.id, content: 'Pull Q3 numbers from the warehouse',
    priority: 2, duration: 90, due: { date: d(1) }, labels: ['quick'],
  });
  const chart = t({
    projectId: report.id, content: 'Build the revenue and retention charts',
    priority: 2, duration: 120, due: { date: d(2) }, dependsOn: [pull.id], labels: ['deep'], energy: 'deep',
  });
  t({
    projectId: report.id, content: 'Draft the Q3 narrative', priority: 1, duration: 240,
    due: { date: d(4) }, deadline: d(6), dependsOn: [chart.id], labels: ['deep'], energy: 'deep',
  });
  t({
    projectId: report.id, content: 'Review Q3 report with Dana', priority: 2, duration: 45,
    due: { date: d(5), time: '15:00' }, labels: ['review'],
  });

  // --- Personal / home ------------------------------------------------
  t({ projectId: home.id, content: 'Renew car insurance', priority: 1, due: { date: d(-1) }, duration: 30, labels: ['errand'] });
  t({ projectId: home.id, content: 'Book dentist appointment', priority: 3, due: { date: T }, duration: 10, labels: ['quick', 'errand'] });
  t({ projectId: home.id, content: 'Water the plants', priority: 4, due: { date: T, recurring: 'every 3 days' }, duration: 10 });
  t({ projectId: home.id, content: 'Take out the bins', priority: 4, due: { date: d(1), recurring: 'every monday' }, duration: 5 });
  t({ projectId: home.id, content: 'Plan Mum\'s 60th birthday party', priority: 2, due: { date: d(9) }, duration: 300 });

  // --- Learning -------------------------------------------------------
  t({
    projectId: learn.id, content: 'Learn Rust ownership and borrowing properly',
    description: 'Everyone says Rust is the future, so it is obviously worth learning.',
    priority: 3, duration: 480, labels: ['deep'], energy: 'deep',
  });
  t({ projectId: learn.id, content: 'Read Designing Data-Intensive Applications', priority: 4, duration: 900 });

  // --- Inbox ----------------------------------------------------------
  t({ projectId: inbox.id, content: 'Reply to Sam about the contract', priority: 2, due: { date: T }, duration: 15, labels: ['email'] });
  t({ projectId: inbox.id, content: 'Follow up on the invoice', priority: 3, labels: ['waiting'] });
  t({ projectId: inbox.id, content: 'Sort out the expenses', priority: 4 });

  // --- Someday --------------------------------------------------------
  t({ projectId: someday.id, content: 'Redesign the personal site', priority: 4, duration: 600 });
  t({ projectId: someday.id, content: 'Learn to make sourdough', priority: 4 });

  /* ------- a little completion history so stats aren't empty ------- */
  const past = [
    ['Set up the staging environment', launch.id, 2], ['Kick-off meeting with the team', launch.id, 4],
    ['Audit the current onboarding funnel', launch.id, 5], ['Agree Q3 report structure', report.id, 3],
    ['Pay the electricity bill', home.id, 1], ['Weekly review', personal.id, 6],
    ['Fix the login redirect bug', launch.id, 1], ['Order new laptop charger', home.id, 8],
    ['Draft API spec', launch.id, 9], ['Cancel unused subscriptions', home.id, 11],
  ];
  past.forEach(([content, projectId, ago], i) => {
    const task = t({ projectId, content, priority: (i % 3) + 1, duration: 45 });
    task.completed = true;
    task.completedAt = Date.now() - ago * 864e5 - i * 36e5;
    task.createdAt = task.completedAt - 3 * 864e5;
    state.activity.push({ id: uid('act'), type: 'complete', text: `Completed “${content}”`, at: task.completedAt, taskId: task.id, karma: 6 });
  });

  /* Backdate creation so the weekly review isn't dominated by the seed
     itself — real lists accumulate over weeks. */
  let n = 0;
  for (const task of state.tasks) {
    if (task.completed) continue;
    const ageDays = [0, 1, 2, 3, 5, 8, 12, 17, 23, 31, 44][n++ % 11];
    task.createdAt = Date.now() - ageDays * 864e5 - (n % 7) * 36e5;
  }

  /* ------------------------------ filters ----------------------------- */
  addFilter({ name: 'Overdue & today', query: 'overdue | today', color: 'tomato', favorite: true });
  addFilter({ name: 'Deep work, unscheduled', query: '@deep & no date', color: 'violet', favorite: true });
  addFilter({ name: 'Waiting on someone', query: '@waiting', color: 'amber' });
  addFilter({ name: 'Blocked', query: 'blocked', color: 'charcoal' });
  addFilter({ name: 'Big rocks', query: 'duration > 180', color: 'pink' });
  addFilter({ name: 'Next 7 days · P1', query: '7 days & p1', color: 'blue' });

  state.ui.view = { type: 'today' };
}
