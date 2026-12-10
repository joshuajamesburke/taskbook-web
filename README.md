# Taskbook

**A task manager with a planning assistant that breaks work down, fits it into your real week, and finds the
holes in your plan.** Live at <https://taskbook.me>.

![Taskbook: Assist turning a syllabus into tasks in a project, and breaking one into steps](landing/og.jpg)

You tell Assist what's on your plate (typed, spoken, or a PDF dropped on it). It asks the few things it can't
guess, turns your answers into tasks, and places them in your working hours around your meetings. Underneath is a
full task manager: projects, sections, sub-tasks, labels, filters, recurring tasks, a calendar, and Todoist's
quick-add syntax.

## What it does

| | |
|---|---|
| **Assist** | One conversation. Ask in your own words ("move everything due Friday to Monday"), or run a command: `/brief`, `/breakdown`, `/review`, `/timeblock`, `/extract`, `/week`. Every change shows as a card with Undo. It asks before it guesses, and remembers how you work. |
| **Time-blocking** | Places tasks into free time: working hours, lunch, busy calendar time, dependencies, deadlines, a deep-work cap, no session over 90 minutes. |
| **Plan review** | Checks the arithmetic (does it fit?), the dependency graph (can it start?) and the reasoning (is "just" doing a lot of work?). Every finding has a one-click fix. |
| **Quick add** | `Draft report #Work @deep p1 tomorrow at 2pm for 90m every other friday {sep 30}` sets everything in one line. |
| **Connections** | Google Calendar (busy times in, blocks out), a two-way Todoist mirror, Canvas assignments and email to-dos in a review list (Incoming). All optional. |
| **Everywhere** | Works offline, syncs across devices, installs as an app, reminds you by push notification. A native Mac app shares the same account. |

## Quick start

You need **Node 22 or later**. There are no packages to install.

```bash
git clone https://github.com/joshuajamesburke/taskbook-web.git
```

```bash
cd taskbook-web
```

```bash
npm start
```

Open <http://localhost:4173> for the landing page and <http://localhost:4173/app> for the app. `serve.mjs` is a
30-line static server; the browser loads the source files directly, with **no build step**. Edit a file and
reload.

The app requires an account, so `/app?signin` shows the sign-in screen first. Sign in with Google or an emailed link.
If the link doesn't bring you back to localhost, `http://localhost:4173/app` needs adding to the Supabase project's
redirect URLs (ask the owner). The landing page's Get started (`/app?try`) instead starts a trial on an account with
no details, which can be saved to a real one later; that needs anonymous sign-ins switched on in Supabase.

A new account starts empty. To explore with sample data, run this in the browser console:

```js
taskbook.demo()    // loads the demo workspace (⌘Z undoes it)
taskbook.clear()   // empties it again
```

## Setting up as a new engineer

1. **Read [Architecture](docs/architecture.md)** (10 minutes). It covers the module map, the one rule that matters
   most (every change to `state` goes through `save(); emit()`), and where data lives.
2. **Run the tests:**

   ```bash
   npm test
   ```

   About 30 seconds. Integration tests drive headless Chrome and skip themselves if Chrome isn't installed (set
   `CHROME_PATH` to point at it). No test reaches a real service.
3. **Make a change, see it, test it.** There is no linter or typechecker, so check UI changes in the browser. A
   bug fix gets a regression test that fails without it. See [Testing](docs/design/testing.md).
4. **Coverage** (optional; fetches c8 through npx):

   ```bash
   npm run coverage
   ```

   This rebuilds `testing/`, which is committed and published at <https://taskbook.me/testing/>.

### Working on the server parts

Most work needs no server. The Worker (`worker/index.js`) holds the secrets for the shared assistant, Google
refresh tokens, push and metrics. Without its secrets every `/api/*` route answers 501, and the app falls back
gracefully: Assist uses its on-device engine (or your own key from Settings → Assistant), Calendar uses a
browser-only sign-in, and reminders work while the app is open. See [The Worker](docs/design/worker.md) for routes
and secrets.

### Deploying

A push to `main` deploys to Cloudflare (`npx wrangler deploy`, empty build command). `wrangler.jsonc` must exist
and name the Worker `taskbook`. `.assetsignore` keeps the Worker source, docs and config off the public site.

## How the code is laid out

```
app.html              the app: loads src/main.js as a module
index.html            the landing page (src/landing/)
privacy.html          the privacy policy
metrics.html          the owner's usage dashboard (src/dashboard/)
sw.js                 service worker: offline and push notifications
src/
  main.js             boot, the sign-in gate, the render loop
  store.js            the single state object, mutations, persistence, undo
  util.js             el() for building DOM, dates, formatting
  ui/                 render functions, one module per part of the screen
    aipanel.js        Assist: the conversation, cards and the / menu
    commands.js       what each / command does
    views.js          Today, Inbox, Upcoming, projects, labels, filters
    task.js           the task row      detail.js   the details panel
    composer.js       quick add         drag.js     moving tasks
    onboard.js        the guided start  tour.js     the Assist tour
    settings.js       Settings          motion.js   springs and transitions
  ai/                 the assistant
    engine.js         the only module the UI imports from here
    llm.js            which model answers, and the calls
    chat.js           Ask: prompt, validation, approval, applying changes
    decompose.js      breakdown   critique.js  plan review
    schedule.js       time-blocking   coach.js  briefs, reviews, notes
  sync.js             Supabase sign-in and cloud copy
  todoist.js gcal.js canvas.js gmail.js incoming.js reminders.js metrics.js
  nlp.js recur.js filters.js     quick add, recurrence, filter queries
styles/               tokens.css (design tokens), app.css, landing.css
worker/               the Cloudflare Worker and its SQL
tests/                unit, adversarial, subsystem, integration
docs/                 everything below
```

## Documentation

**[docs/](docs/README.md)** is the full index.

**Design docs** explain how each subsystem works and why:

- [Architecture](docs/architecture.md): the overview, with diagrams
- [State, rendering and persistence](docs/design/state-and-rendering.md)
- [Assist](docs/design/assist.md): engines, Ask, questions, approval, memory, commands, files, voice
- [The planning engine](docs/design/planning-engine.md): breakdown, plan review, time-blocking, coaching
- [Accounts and sync](docs/design/sync-and-accounts.md)
- [Todoist mirror](docs/design/todoist.md) · [Google Calendar](docs/design/google-calendar.md) ·
  [Incoming: Canvas and Gmail](docs/design/incoming.md)
- [The Worker](docs/design/worker.md) · [Reminders, push and offline](docs/design/reminders.md) ·
  [Usage metrics](docs/design/metrics.md)
- [Quick add, recurrence and filters](docs/design/parsing.md)
- [The guided start and the tour](docs/design/onboarding.md) · [The landing page](docs/design/landing.md)
- [Testing](docs/design/testing.md) · [The Mac app](docs/design/mac-app.md)

**UI/UX specs** describe what it should look like and how it responds:

- [User stories](docs/ui/user-stories.md) · [Design system](docs/ui/design-system.md)
- [App shell and views](docs/ui/app-shell.md) · [Tasks](docs/ui/tasks.md) ·
  [Assist panel](docs/ui/assist-panel.md) · [Gate, setup and Settings](docs/ui/setup-and-gate.md)
- [Interactions](docs/ui/interactions.md): keyboard, drag, undo, toasts, motion

**Reference:** [Defaults](docs/defaults.md) · [Known gaps](docs/known-gaps.md)

**Designs for what's next:** [Field-level sync merge](docs/proposals/sync-merge.md) ·
[Assist's questions on the Mac](docs/proposals/mac-assist-questions.md) ·
[Forward to Taskbook](docs/proposals/forward-to-taskbook.md) ·
[Outlook calendars](docs/proposals/outlook-calendar.md) · [Shared projects](docs/proposals/shared-projects.md)

## Ground rules

- **No build step, no framework, no dependencies.** Anything new must run unbundled from source in a browser.
- **Never change `state` without `save(); emit()`.** Take a `snapshot(label)` before anything destructive.
- **A text field in a redrawn view needs `keep()`**, or a background sync will discard what is being typed.
- **Assist proposes; Taskbook disposes.** Model output goes through `sanitize` and `needsApproval`. Don't loosen
  them.
- **Credentials never go in `state`.** Model keys are stripped before upload; integration tokens live in their own
  `localStorage` keys.
- **Colours come from `styles/tokens.css`.** Lime is a fill, never text.
- [`CLAUDE.md`](CLAUDE.md) has the full list, written for AI coding agents but useful to anyone.
