# Architecture

How Taskbook is put together, from the browser tab to the services it talks to. Read this first. Each subsystem
then has its own design doc under [`design/`](design/), which explains why it works the way it does.

## The shape of it

Taskbook is a single-page app written as plain ES modules. There is no build step, framework, bundler or npm
dependency. `app.html` loads `src/main.js` with `<script type="module">` and the browser resolves every import
straight from the source tree. The one piece of server code is a Cloudflare Worker (`worker/index.js`). Everything
else is static files.

```mermaid
flowchart LR
  subgraph Browser
    A[app.html] --> M[src/main.js]
    M --> S[(store.js<br/>state)]
    M --> UI[src/ui/*<br/>render functions]
    UI --> S
    UI --> AI[src/ai/*<br/>the assistant]
    AI --> S
    S --> LS[(localStorage<br/>taskbook.v1)]
    S -. onSave .-> SY[sync.js]
    S -. onSave .-> TD[todoist.js]
    S -. onSave .-> GC[gcal.js]
    S -. onSave .-> RM[reminders.js]
    SW[sw.js<br/>service worker]
  end
  subgraph Cloudflare
    ST[Static assets]
    W[Worker<br/>/api/*]
  end
  subgraph Supabase
    AU[Auth]
    DB[(taskbooks<br/>google_tokens<br/>gmail_tokens<br/>push_subs, reminders<br/>metrics_daily)]
  end
  A -- GET --> ST
  SY -- row per user --> DB
  SY -- sign-in --> AU
  AI -- POST /api/ai --> W
  GC -- /api/gcal/* --> W
  RM -- /api/push/* --> W
  W --> DB
  W --> GEM[Gemini API]
  W --> GOO[Google OAuth]
  W --> CAN[A school's Canvas]
  W -- Web Push --> PUSH[Push services]
  PUSH --> SW
  TD -- Sync API, direct --> TOD[Todoist]
  GC -- Calendar API, direct --> GAPI[Google Calendar]
  AI -. own key, direct .-> LLM[Anthropic / Gemini]
```

The solid lines are always present for a signed-in user. Dotted lines are optional: a user's own model key, and
the hooks that only do anything once Todoist or Google is connected.

## Layers

| Layer | Where | What it owns |
|---|---|---|
| Pages | `index.html`, `app.html`, `privacy.html`, `metrics.html` | The landing page, the app, the privacy policy, and the owner's usage dashboard. Each loads its own entry module. |
| State | `src/store.js` | The one mutable `state` object, every mutation, persistence to `localStorage`, the undo stack, and derived selectors such as counts and karma. |
| Rendering | `src/main.js`, `src/ui/*.js` | `render()` rebuilds the whole shell from `state` on every change. Render functions build DOM with `el()` from `util.js`. |
| Assistant | `src/ai/*.js` | Task breakdown, plan review, time-blocking and coaching, which run on the device, plus the model adapter (`llm.js`) and the conversational assistant (`chat.js`). The UI imports only `engine.js`. |
| Integrations | `src/sync.js`, `src/todoist.js`, `src/gcal.js`, `src/canvas.js`, `src/gmail.js`, `src/incoming.js`, `src/reminders.js`, `src/metrics.js`, `src/visit.js` | Every connection to the outside world, each optional except the account. |
| Language | `src/nlp.js`, `src/recur.js`, `src/filters.js` | Quick-add parsing, recurrence rules, and the filter query language. Pure functions with no DOM. |
| Server | `worker/index.js`, `worker/push.js`, `worker/*.sql` | The routes that need a secret: Google refresh tokens, the shared model key, the Canvas pass-through, Web Push and metrics. |
| Offline | `sw.js`, `manifest.webmanifest` | Shows push notifications, opens the app offline, and makes it installable. |

## What happens when the app opens

```mermaid
sequenceDiagram
  participant B as Browser
  participant H as app.html head script
  participant M as main.js
  participant S as store.js
  participant Y as sync.js
  participant G as ui/gate.js
  B->>H: GET /app
  H->>H: Supabase session in localStorage?
  alt no session, no ?signin or ?try, and no sign-in coming back
    H->>B: location.replace('/')  (the landing page)
  end
  B->>M: import src/main.js
  M->>S: load() or blank()
  M->>Y: startSync()
  opt ?try (Get started), a browser never signed in, with no work of its own
    M->>Y: startTrial(): an anonymous account, no cloud copy until it is saved
  end
  M->>M: gate()
  alt not signed in
    M->>G: showGate()  (nothing renders, no keys, no network)
  else signed in (checked locally, so it works offline)
    M->>M: open(): subscribe(render), render()
    M->>M: start metrics, shortcuts, Todoist, Calendar, Canvas, Gmail
    M->>M: start the guided start, reminders, auto review
    Y-->>S: reconcile(): download the account copy if it is newer
    S-->>M: emit() → render()
  end
```

Two details matter here:

- **The session check is local.** Signing in requires the network, but opening the app afterwards does not, so a
  signed-in user can open Taskbook on a plane.
- **The store loads before the gate.** A first sign-in can then upload what this browser already has. Nothing is
  rendered behind the gate, though, and no integration starts until `open()` runs.

## The core loop: mutate, save, emit, render

Every change goes through the same four steps.

1. **Mutate.** A function in `store.js` changes `state` (`addTask`, `updateTask`, `moveTask`…). A destructive one is
   preceded by `snapshot(label)`, so it can be undone.
2. **Save.** `save()` runs the `onSave` hooks synchronously, then writes to `localStorage` 180 ms later. The hooks
   belong to `sync.js` (cloud upload), `todoist.js` and `gcal.js` (a pass soon), and `reminders.js` (upload the
   coming week's reminders).
3. **Emit.** `emit()` schedules every subscriber for the next frame. Calls in the same frame collapse into one.
4. **Render.** `render()` in `main.js` redraws the sidebar, the main view, the details panel and the Assist panel
   from scratch. Focused fields and scroll positions are carried across (see
   [State and rendering](design/state-and-rendering.md)).

Integrations never call into mutations, and mutations never call integrations. Todoist, Google Calendar and
reminders all work out what changed by **diffing** `state` against what they last sent. Any new way of changing a
task is therefore picked up by all of them with no extra code.

## Where data lives

| Data | Where | Synced? | Why there |
|---|---|---|---|
| Tasks, projects, sections, labels, filters, activity, settings, Assist threads, Assist memory, Incoming queue | `state` → `localStorage['taskbook.v1']` → Supabase `taskbooks.data` | Yes | The working copy is always the browser's. The cloud copy is a mirror so a second device sees the same data. |
| Per-device layout (sidebar width, collapsed sections, view layout) | `state.ui` → `localStorage` | No | A laptop and a phone want different layouts. |
| Model API keys (`apiKey`, `geminiKey`) | `state.settings` | **Stripped before upload** | A key typed on one device should never leave it. |
| Todoist token, Google access tokens, Canvas address and token, the Gmail flag | `localStorage['taskbook.todoist' / '.gcal' / '.canvas' / '.gmail']` | No | Credentials are never put in `state`, so they can never reach the synced blob. |
| Google refresh tokens | Supabase `google_tokens`, `gmail_tokens` | Server only | Held by the Worker under the service role. No policies, so no user can read another's. |
| Push subscriptions and the coming week's reminders | Supabase `push_subs`, `reminders` | Server only | The Worker's cron needs them when every tab is closed. |
| Usage counts | Supabase `metrics_daily` | Server only | Numbers only, under a salted hash of the user id. |
| Files given to Assist | Memory, for the session | No | Files are sent with a request and never stored. |

## The assistant boundary

`src/ai/engine.js` is the only module the UI imports from `src/ai/`. It re-exports everything else and turns a
review finding's `fix` descriptor into a real mutation. Because of this boundary, the planning engine can be
tested without a DOM (`tests/unit`, `tests/subsystem`), and the UI never needs to know which engine answered.

`llm.js` decides which engine answers (`provider()`):

| `settings.aiMode` | Engine | Who pays |
|---|---|---|
| `shared` (the default) | Gemini Flash-Lite through `POST /api/ai` | Taskbook, up to 25 calls per account per day |
| `claude` | Anthropic's Messages API, called from the browser | The user's own key |
| `gemini` | Google's Generative Language API, called from the browser | The user's own key |
| `local`, or shared while signed out or over the limit | The on-device engine (`decompose`, `critique`, `schedule`, `coach`) | Nobody |

Every model call falls back to the on-device result if it fails, which is why that engine must keep working. See
[Assist](design/assist.md) and [the planning engine](design/planning-engine.md).

## Deploy topology

- **Cloudflare Workers static assets** serve the repository root (`wrangler.jsonc`). `.assetsignore` keeps the
  Worker source, the docs, the tests' tooling and the config files off the public site.
- **The Worker** answers only `/api/*`. Every other path is a static file. It also 302-redirects its
  `*.workers.dev` hostname to `taskbook.me`, so sign-ins and browser storage never split across two origins.
- **Supabase** provides authentication (Google and magic link) and Postgres with row-level security.
- **A push to `main` deploys.** Cloudflare's Git integration runs `npx wrangler deploy` with an empty build
  command.

## Related repositories

`../Taskbook_mac` is a native SwiftUI client on the same account and the same data. Some parts of this repository
are copied into it and have to be carried over by hand. See [The Mac app](design/mac-app.md).

## Glossary

| Term | Meaning |
|---|---|
| **Assist** | The assistant panel on the right: one conversation plus `/` commands. |
| **Ask** | A plain-language turn in Assist (as opposed to a `/` command), handled by `ai/chat.js`. |
| **Change card** | What a command or an Ask turn shows after it changes tasks: before → after, a preview, Show all, and Undo. |
| **Time block** | A planned session for a task, stored in `t.timeBlock` as `[{start, end}]` in floating local time. |
| **Incoming** | The review queue for work found in Canvas and Gmail. Nothing becomes a task without a yes. |
| **The gate** | The sign-in screen that covers the app until the browser has a session. |
| **The guided start** | Five-step onboarding for a new, empty account (`ui/onboard.js`). |
| **Floating time** | `YYYY-MM-DDTHH:MM` with no zone: 9:00 means 9:00 wherever the user is. |
| **Echo** | A change an integration reads back that it made itself. Recognised by fingerprint and ignored. |
