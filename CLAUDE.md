# Taskbook

A task manager with a planning assistant that decomposes work, time-blocks it, and finds the flaws in
the plan. Vanilla ES modules in the browser — **no build step, no framework, no bundler, no npm
dependencies.** `app.html` loads `src/main.js` as `<script type="module">` and the browser does the rest.
Keep it that way: anything new must run unbundled from source in a browser.

## Run it

```bash
npm start          # node serve.mjs → http://localhost:4173 (landing) and /app (the app)
```

`serve.mjs` is a ~30-line static file server for local preview only. It is not used in production and is
excluded from the deploy. There is no linter and no typechecker; verify UI changes in the browser.

## Docs

`docs/` holds the human-facing documentation, indexed from `README.md` and `docs/README.md`: an architecture
overview, one design doc per subsystem (`docs/design/`), UI/UX specs (`docs/ui/`), `docs/defaults.md`,
`docs/known-gaps.md` (intended vs actual behaviour, each with a matching `TODO(name)` in the code) and designs for
unbuilt features (`docs/proposals/`). This file is the condensed version for agents. **A change to behaviour updates
the doc that describes it in the same commit**, and closing a known gap removes its entry and its TODO. `docs` is in
`.assetsignore`, so it is on GitHub but not on taskbook.me.

## Tests

```bash
npm test           # every test, with Node's own runner (node:test); about 30 seconds
npm run coverage   # the same under c8 (fetched by npx), then rebuilds testing/
```

No dependencies, in keeping with the rest. `tests/unit`, `tests/adversarial` (hostile model output, prompt injection
from a document, 9,000 fuzzed inputs, attacks on the Worker's routes), `tests/subsystem` (Assist from request to tasks)
and `tests/integration` (in headless Chrome over the DevTools protocol, skipped where Chrome isn't installed: the landing
page through the guided start to a planned week, every screen of the demo workspace, the Todoist mirror both ways,
Calendar, Gmail and Canvas, and files dropped on Assist with the questions that ask for them). `tests/setup.mjs` pins the clock to Thursday 12 November 2026,
09:00 in Los Angeles, and stands in for the browser's globals; `tests/model.mjs` fakes the model at `fetch`, so the
app's own llm.js and chat.js run untouched. In the browser, `browser.mjs` fakes the edges instead: `modelSays` queues the
model's answers, `serverSays` answers Taskbook's own `/api/*`, and `fakeHost` stands in for Todoist's and Google's APIs
(a request to one with no stand-in gets a 503, so no test reaches a real service). The browser tests hand their coverage
to c8, so code that only runs in a page counts too.

`testing/` is generated and committed, and served at <https://taskbook.me/testing/> (the course's coverage report):
`index.html` from `tests/report.mjs`, the line-by-line `coverage/` (src only; the Worker's source isn't published) and
`results.xml`. Each kind of test's example on that page is cut from its file between `// #region <kind>` and
`// #endregion`, so keep those markers. A bug fix gets a regression test that fails without it.

## Architecture

```
app.html → src/main.js ──→ src/store.js      state + persistence + mutations
                         ├─→ src/ui/*.js       render functions (no framework)
                         │     aipanel.js      Assist: one conversation + the / menu
                         │     commands.js     what each / command does
                         │     fixmodals.js    the plan-review fixes that need a per-task decision
                         │     motion.js       springs, FLIP, entrances and exits
                         │     files.js        what the user hands Assist: picked, dropped or pasted
                         │     save.js         saving a trial to an account, wherever it is offered
                         ├─→ src/ai/*.js       the assistant
                         ├─→ src/sync.js       optional Supabase copy
                         ├─→ src/todoist.js    optional two-way Todoist mirror
                         ├─→ src/gcal.js       optional Google Calendar sync
                         ├─→ src/reminders.js  notifications, push, the service worker and install
                         ├─→ src/metrics.js    usage counts for /metrics (numbers only)
                         └─→ src/canvas.js, src/gmail.js → src/incoming.js   work found elsewhere, queued for a yes
```

**State and rendering.** `store.js` holds one mutable `state` object — the single source of truth.
Mutations (`addTask`, `toggleTask`, `moveTask`, …) change it, then call `save()` and `emit()`. `emit()`
coalesces subscribers into one frame (rAF plus a timer, because a hidden tab never services rAF), and
`main.js`'s `render()` redraws the whole shell from scratch. There is no virtual DOM and no diffing:
render functions build nodes with `el()` from `util.js` and replace their host's children. Scroll position
is preserved manually around the redraw.

**Never mutate `state` without `save(); emit()`** — the UI will silently go stale.

`state.ui` holds view/selection state; the small persistent parts of it (collapsed sections, layout,
sidebar width) are saved, the rest is per-session. `state.chat` holds the Assist threads — they are in
the saved blob, so a conversation survives a reload and follows the user to their other devices. Threads
are capped (20 threads × 80 messages) because they share the sync payload with the tasks, and the rich
output of a command (the brief, the plan review) is **rebuilt live, never stored** — only the sentence
and the change card are.

**Undo** is a JSON snapshot stack. Call `snapshot(label)` *before* a destructive mutation, then
`toastUndo(msg)` to offer the revert.

**Persistence.** `persisted()` builds the blob, `applyPersisted(d)` restores it, `save()` debounces the
`localStorage` write by 180ms and runs `onSave` hooks synchronously first, and a pending write is flushed on
`pagehide` (an edit just before a redirect to Google was being lost). Key: `taskbook.v1`.

**The assistant** (`src/ai/`) is local, deterministic and offline by default: `decompose.js` (archetype
templates), `critique.js` (a structural arithmetic/graph pass plus a rhetorical-tell pass), `schedule.js`
(time blocking against working hours, dependencies and a deep-work cap, never into the part of today that has gone;
a session that fits its gap whole beats a partial one, and no remainder under 25 minutes is left unless the week is
too cut up for anything else; `/timeblock` leaves a task with a set time where it is, since it is an appointment), `coach.js` (briefs, reviews,
note extraction). `llm.js` picks the engine: **`shared` is the default** — Taskbook's own key, proxied through
`POST /api/ai` on the Worker (Gemini Flash-Lite, 25 calls per account per day, counted in Supabase by
`bump_ai_usage`). Over the allowance or signed out, it falls back to the on-device engine, which is why
that engine must keep working. A user can also supply their own key — Claude
(`api.anthropic.com/v1/messages`) or Gemini (`generativelanguage.googleapis.com`, key in the
`x-goog-api-key` header, never `?key=`) — and falls back to the local result whenever a call fails.
`provider()` is the single source of truth for which is active; label results with it rather than
hardcoding a provider name, and strip any new key from `cloudData()` in `sync.js`. `engine.js` is the only module the UI imports from —
it re-exports everything and resolves `fix` descriptors into real mutations. Keep that boundary.

**Ask** (`ai/chat.js` + `ui/chat.js`) is the conversational assistant, and what Assist opens on everywhere: `A` in a
project used to run its plan review, and the user wants a review only when they ask for one. Each turn sends a
compact task list (`buildContext`, trimmed to 400 by relevance) plus earlier turns, and gets back `{reply, actions}`. **The model only proposes**: `sanitize`
keeps a closed set of actions (`add`, `update`, `complete`, `delete`, and `project` to create one) that refer
to real task ids, and `applyActions` applies them as one `snapshot`. A project is found by name through `projectNamed`
(store.js), which ignores case, a leading `#`, spacing, punctuation and emoji: an exact match made a second "School"
every time the model wrote "#School", the form its task list uses; a change's Undo also removes any project
it created, if nothing has been put in it since. Anything from an attached file, any deletion, or more
than 10 changes waits for approval (`needsApproval`) — that is the defence against instructions hidden
in a PDF, so don't loosen it. PDFs and images go to the model natively as attachments; text files are
inlined as quoted material. **Ask asks before it guesses**: a task made on a wrong guess costs the user what making
it would have, and any question can be skipped, so whenever it is about to plan something new it returns up to five
`questions` with options instead of actions (the user asked for it to ask often, and to ask more, since skipping
is free). The panel shows them one at a time with a tab each: a pick moves on, Next leaves one unanswered, Skip all
goes ahead on its best guess, Continue sends. The answers (or the skip) go back as a follow-up turn that may not
ask again (`noQuestions`; `sanitizeQuestions` drops any it sends), so a request is never asked about twice, and
typing a reply instead of picking counts as answering. A single plain task, a question about their tasks, a clear
change to existing ones, or anything the task list already answers gets no question. Documents never ask.
**Ask knows what it can't know**: before planning work it fills `unsure` (first in the schema, so it is written before the
actions) with what it would be guessing at that decides whether its tasks help (what the assignment asks, when it is due,
what they are stuck on); steps anyone could write for anyone don't count as help. A small model lists doubts and plans
anyway, so when it does, `askAssistant` holds the actions and asks the doubts back (`unsureQuestions`: a file question
where a document is what's missing, otherwise text), only for new work (a project or more than one task, never one plain
task) and never on a turn that may not ask. A question may carry `input: 'text'` (a bigger box) or `'file'` (attach it or
drop it on the card, or type instead). Files given as an answer are held for the session in `answerFiles`, never in the
synced message (the answer reads back as `name (attached)`), and go with the follow-up as attachments, so its actions
wait for approval like any file's. With Think harder the second look may also turn a guessing draft into questions, but
only when `askable`; a check that asks where it may not is thrown away, since its emptied actions would leave nothing.
Files reach Assist through `ui/files.js` (one set of limits): the paperclip, a drop on the panel (on a file question it
goes to that answer, anywhere else to the composer), a drop anywhere else in the app (opens Assist with it; refused behind
the gate and in the guided start, so the browser never opens a file in Taskbook's place), and a pasted screenshot (a paste
carrying HTML stays text, since other apps put a picture of rich text on the clipboard).
**Assist remembers** (`ai/memory.js`, `state.memory.notes`, synced): short notes about how the user works,
from three sources: what they tell it ("remember…", source `told`), habits Ask notices (`noticed`), and answers
to its occasional preference question (`asked`, at most one a day, saved straight to memory with no second call).
`llm.js` puts the notes, plus the calibration from time check-ins (`t.actual`, asked by `ui/nudge.js` after an
estimated task is finished, twice a day at most), at the top of **every** model prompt, so each command follows
them. Ask alone also sees what it learns from: `corrections()` (fields the user changed on tasks Assist created,
diffed against `aiMeta.orig`, which `addTask` records) and `recentRequests()` from other threads; it returns
`remember`/`forget`, applied by `applyMemory` and shown under the reply with Forget. Never learn from a turn with
an attachment, and notes are preferences: they can't loosen `needsApproval`. Settings → Assistant lists and edits
them and holds the `learn` and `askActuals` switches. The privacy page describes all of this; keep it in step.
**Voice** (`ui/voice.js`, the browser's Web Speech API, so no key and no cost; hidden where unsupported, i.e.
Firefox): the mic in Assist's composer is a ramble, words shown live, Done sends them as a spoken turn
(`voice: true`, a "Spoken" tag), Stop keeps them to edit, Esc throws them away; `listen()` restarts the
sessions browsers end after a pause so a long ramble keeps going. A spoken turn tells the model to expect
speech, and its actions always wait for approval, like a file's, because a misheard word shouldn't become
a task unseen. Quick add's mic dictates one task into the field so the parser reads it. Taskbook only
receives text; the privacy page says the browser's speech service hears the audio.
**Think harder** (`settings.thinkMore`, off by default, Settings → Assistant only; the user wanted it invisible,
not a button in the composer): every model reasons for longer (Claude `output_config.effort: 'xhigh'`, Gemini
`thinkingLevel: 'HIGH'`, the shared key via the Worker's `think: 'high'` with more output headroom), and in
`askJSON` an answer that creates or changes something (a non-empty array other than questions or memory) gets
a second look: a call with `SECOND_LOOK` reviews the draft against the original instructions and input and
returns it corrected. Nothing about it shows in the thread. The corrected answer still goes through the same
sanitising, a failed second look keeps the draft, and missing keys keep the draft's values. Plain answers and
question cards don't get one, because on the shared key it costs a second daily call.
Claude requests: current models reject `temperature` (400) and take no thinking budget, so depth is effort alone,
`max_tokens` is 16000 to leave room for thinking, only text blocks are the answer, and Opus/Sonnet send
`fallbacks: 'default'` with the `server-side-fallback-2026-07-01` beta (not Haiku). Old saved model ids map to
their successors in `applyPersisted`.
Assist should be generous: anything to do with the user's work, studies, plans or
schedule is in scope, including planning and short advice. Only what plainly isn't planning (finished code,
essays or articles, homework answers, unrelated chat) is declined, by the system prompt and, for the shared key,
by a `GUARD` the Worker prepends server-side, so the browser can't remove it. Both say "when unsure, help": the
user found the stricter version refusing ordinary requests like making a project, so don't tighten it again.

**The guided start** (`ui/onboard.js`): a new account with no tasks meets five skippable steps on a full-screen
page like the gate, once its account copy has landed (`sync.ready`), and never again (`settings.onboarded`, synced;
Settings → General → Run it again, or `taskbook.onboard()`). Assist is what sets Taskbook apart, so the flow builds to
it: 1. what it's for (school, work, a side project, life admin, any mix); 2. hours, with presets suggested from step 1,
written to the working hours and a capacity of three quarters of the window; 3. the connections that fit (Canvas and
Gmail for school, Gmail and Todoist for work…), Canvas and Todoist inline; 4. a brain dump (typed or spoken; the
button is the lime "Plan it with Assist"); 5. **Assist plans it inside setup**, not after it closes: `askAssistant`
reads the dump (as speech if it was dictated) and may ask its questions, shown all at once with Skip (a file question
takes one attached or dropped, sent with the answers); the answers go back as a turn that can't ask again; what it proposes is listed for a yes, grouped by project, deletions unticked
(so `needsApproval` is always met); "Add N and plan my week" applies it, runs `planSchedule` on the new tasks that
have no time of their own, and shows the week. With no model, or a failed call, each line goes through
`parseQuickAdd` instead and is still planned. The exchange is saved as an Assist thread (the questions, an applied
action card and a time-block change card, both undoable), and finishing opens Upcoming with that thread in the panel.
The answers to 1 and 2 become memory notes (source `asked`, flagged `onboard` so a re-run replaces them), previewed
under each step as "Assist will remember" and saved **before** the plan call, so that prompt and every later one knows
who they are. Google's consent screen leaves the page, so progress sits in sessionStorage (`taskbook.onboard`) and the
flow resumes at the same step; Assist's answer isn't kept there, so a reload on step 5 asks again, unless the plan was
already made (`p.planned`), which would make every task twice. The global shortcuts are off while it is up
(`body.onboarding`). Without a plan it finishes on Incoming if something is waiting there, otherwise Today.
**Skipping Assist asks first** (the user asked for it to be harder): Skip setup, Esc, or Skip this on an empty brain
dump, before anything is planned, shows a step in the card saying what Assist would do, with "Plan my week with
Assist" (straight to the brain dump) in focus and "Skip anyway" a second press; mid-plan it says what is waiting.
Esc there stays. Counted as `ob_skip_asked` and `ob_skip_back`.

**The Assist tour** (`ui/tour.js`): what the guided start doesn't show, tried on the user's own tasks. Six steps (own
words, `/breakdown`, `/timeblock`, `/review`, `/brief`, "remember…"), a card in the sidebar (`settings.tour =
{done, hidden}`, synced) until all are done or it is hidden. Try it opens Assist with the step written in and waiting
for Enter (`state.ui.aiPanel.prime`, read by `primeFor`: their nearest dated task to move, their biggest task to break
down, a sentence to finish), with a card above the composer saying why; a step is ticked only when it has run
(`tried()` in aipanel.js after a command or an Ask turn, a `told` memory note for "remember"), and the card then
offers the next. Finishing the guided start starts it (a planned week ticks `/timeblock`) and opens Assist on its
first step, except after "Skip anyway". Settings → General and `taskbook.tour()` bring it back.

Other pieces worth knowing: `nlp.js` parses quick-add text ("tomorrow at 2pm for 90m every other friday"),
`filters.js` implements the Todoist-style filter query language, `recur.js` handles recurrence.

## Supabase sync (optional)

`src/sync.js` keeps a cloud copy of the same blob `localStorage` holds — one row per user in
`public.taskbooks` (`user_id` primary key, `data` jsonb, RLS on), magic-link email auth, project
`vzgfjwswkotvvykwiqzd`. The publishable key in that file is meant to be public; RLS is what protects rows.

- Two ways in: `signInWithGoogle()` (Supabase's Google provider) and the magic link. Keep both — Google
  is the default path, the link is the fallback when Google sign-in is unavailable.
- Signing in with Google can carry the calendar grant: with `CALENDAR_SCOPES` plus `access_type=offline`
  and `prompt=consent`, Supabase returns `provider_refresh_token` **only in the session right after
  consent**, so `onGoogleGrant()` fires immediately and gcal.js posts it to `/api/gcal/adopt`. Google
  withholds it on a repeat grant, and the Calendar tab's own Connect flow is the fallback.
- The browser is always the working copy, and offline must keep working. An account is required: without a
  Supabase session in `localStorage` the app stays behind the sign-in gate (`ui/gate.js`), and nothing renders,
  takes keys or talks to Todoist or Google until there is one. The check is local, so a signed-in user opens
  offline. Signing out puts the gate back and leaves the local copy in place.
- Uploads are debounced 1.5s behind `onSave`; a `taskbook.sync` meta entry tracks `{userId, dirty, cloudAt}`
  so edits made offline push on the next load.
- `apiKey` and per-device layout are stripped before upload.
- Never overwrite either side silently: first sign-in on a browser with work of its own asks which copy wins.
  A browser with only a new account's empty Inbox takes the account's copy without asking.
- **Trials** (`/app?try`, where the landing's Get started goes): `startTrial()` makes an anonymous Supabase account
  (`is_anonymous`), so a visitor plans a real week before giving anything. Only for a browser with no session, never
  signed in (`taskbook.member`) and no work of its own; a failure, or 8 seconds without one, falls back to the gate
  (`trial_fail`). A trial has **no cloud copy** (`reconcile` and `push` skip anonymous users). Saving keeps the same
  account: Google's button calls `linkIdentity` (needs Supabase's "Allow manual linking"), email calls
  `updateUser({email})` and the link finishes it; the same id losing `is_anonymous` pushes the first copy. When the
  Google account or address already has Taskbook it signs in there instead, and the usual first-sign-in rules carry
  the work. `taskbook.trial` holds the trial's id so `sync.saved` can say `'linked'` or `'switched'` even on the page
  the email link opens. `ui/save.js` builds every save offer (under the guided start's planned week, the sidebar card,
  Settings → Sync). The Worker gives a trial 15 shared calls (`TRIAL_CALLS`) and deletes trials unused for 30 days
  (`worker/trial.sql`, `delete_stale_trials`, from the cron at 04:17 UTC). Needs "Allow anonymous sign-ins".
- Redirect URLs in Supabase → Authentication must include the scheme, and `https://taskbook.me/app` (sign-ins
  return to the page they started on). If it is missing, Supabase falls back to the Site URL and the
  landing's head script forwards the session on to `/app`. A bare hostname in **Site URL**
  sends magic links to `https://<ref>.supabase.co/<hostname>` → `{"error":"requested path is invalid"}`.

## Todoist mirror (optional)

`src/todoist.js` keeps the projects ticked in Settings → Todoist in step with Todoist, **both ways**
(each pass pulls, then pushes). It talks to the
unified API v1 Sync endpoint (`POST api.todoist.com/api/v1/sync`, form-encoded, ≤100 commands per request)
straight from the browser — Todoist's CORS allows it. REST v2 is shut down (HTTP 410); ignore examples
that use it.

- Auth is the user's personal API token, kept in `localStorage['taskbook.todoist']` with the per-device
  `known` map (Taskbook id → Todoist id) used to detect deletions. Never put the token in `state`.
- Change detection is a diff, not per-mutation hooks: every task, project and section carries a
  `todoist` link (`{id, h, hd, loc, done, at}` on tasks) holding fingerprints of what Todoist last got.
  Links live in `state`, so they sync through Supabase and a second device doesn't create duplicates.
  Anything that mutates tasks is picked up automatically — don't add Todoist calls to mutations.
- Mapping quirks: priority is inverted (Taskbook p1 → API `4`); times go as floating
  `YYYY-MM-DDTHH:MM:SS`; recurrence goes as a due `string`; duration is only sent for timed tasks.
- Recurring completion: Taskbook advances the date itself, so the mirror sends `item_close` (which
  advances Todoist's copy) and skips the date change.
- Safety: more than 3 deletions in either direction asks first; a pass waits for Supabase's first download
  (`sync.ready`); a task deleted in Todoist that we then fail to update marks the link `gone`.
- Pulling (`pullChanges`) uses the stored `syncToken` for incremental reads, so a closed app catches up on
  open; a 30s poll and a visibilitychange handler cover an open one. Conflict rule: an unsent local edit
  (`hash(fieldsOf(t)) !== link.h`) wins, otherwise Todoist's version is applied; anything matching the
  fingerprint is our own echo. `meta.since` is the starting line — Todoist tasks older than the connection
  are never imported. A recurring task completed in Todoist arrives as a date jump, so it is logged as a
  completion here (keeping streaks honest) and `link.at` is set so it isn't closed back.

## Google Calendar (optional)

`src/gcal.js` writes time blocks to a calendar Taskbook creates for itself ("Taskbook"), pulls moves and
deletions made there back into the blocks, and reads busy times across the user's calendars so
`schedule.js`'s `pinned()` treats them as taken (`busyOn(day)`) and the calendar view can draw them.

- Scopes are deliberately the narrowest: `calendar.app.created` (only calendars this app made) +
  `calendar.freebusy` (availability) + `calendar.calendarlist.readonly` (calendar names, so shared and
  work calendars can be included — reading only the primary one was why nothing showed up). **Event
  contents are never requested**: the UI says "Busy" and the cache holds times only. Don't "improve" this
  by reading events; the user asked for busy-only twice. Access tokens live in
  `localStorage['taskbook.gcal']` and never in `state`.
- A task with a due time but no sessions syncs as its own event (`gcalTimedTasks`); its `t.gcal` entry is
  marked `due: true`, so a move in Google updates `t.due`/`t.duration` rather than a block.
- Polling backs off while nothing changes (`POLL_STEPS`: 1m → 3m → 10m → 30m). A local save, tab focus,
  or any change found on either side calls `noteChange()`/`pollFast()` and resets it. A hidden tab makes
  no calls. Idle costs ~4 requests an hour; don't reintroduce a fixed interval.
- **Two sign-in paths.** Preferred: `worker/index.js` holds the refresh token per user, so a signed-in
  user connects once and never reconnects. Fallback (signed out, or a deployment without the Worker
  configured): Google Identity Services in the browser, where tokens last an hour — `armRenewal()`
  borrows the user's next click to renew silently, with a Reconnect toast behind it, and `preloadGis()`
  runs when the Settings tab opens so the click isn't spent loading a script.
- **`APP_CLIENT_ID` in `gcal.js` is the app's own OAuth client id** (public, like the Supabase key).
  Filled in, nobody ever sees Google Cloud Console — that is the point; `state.settings.gcalClientId`
  is only a fallback for forks on another domain (`needsOwnClientId()` drives the Settings field).
- Identity is a set diff, not per-block ids: every writer replaces `timeBlock` wholesale, so `t.gcal`
  holds the last-synced `{id, start, end, s}` per event and each pass pairs wanted blocks with events —
  same times first, then leftovers in order (a move), then create/delete the rest. Pull matches an event
  back to its block through `t.gcal`, so our own writes are recognised as echoes.
- A finished task keeps its past sessions as events and loses its future ones. Deleting a task deletes
  its events (tracked through the per-device `known` map, as with Todoist).
- `gcalCalendarId` is in `state.settings` so a second device reuses the calendar; a pass waits for
  `sync.ready` for the same reason.

## Canvas and Gmail (optional): Incoming

Both feed one review list, **Incoming** (`src/incoming.js` for the queue, `ui/incoming.js` for the view, a sidebar row
that appears once either is connected or something is waiting). Nothing from either becomes a task on its own:
`state.incoming` (`{items, skipped, seen}`, synced, so a second device sees what the first accepted) holds the
proposals, keyed per item so the same thing is never offered twice, and a skip is remembered until it is restored:
`skipped` holds the keys (600), `skippedItems` the latest 60 in full for the folded Skipped list and its Restore; an
older skip can only be looked for again (`forgetBareSkips`: Canvas re-offers it, an email's id leaves `seen`). Accept makes the
task linked back to its source (`t.canvas = {key, due, closed, link}` or `t.gmail = {key, link}`), labelled `@canvas` or
`@email` so a filter finds them (an existing label of that name is reused). The link is shown as a link on the row and as
**From** in the detail panel, never pasted into the description, which is plain text; a Canvas task's description is the
assignment's own (plain text, 2,000 characters). `applyPersisted` moves the link out of older tasks' descriptions once; Accept and Skip carry their own
inverse for Undo (`restoreIncoming`), like a change card, rather than relying on the snapshot stack.

- **Canvas** (`src/canvas.js`): every school runs its own Canvas, so there is no single sign-in. Two ways in, both
  kept in `localStorage['taskbook.canvas']` and never in `state`: the calendar feed link (works anywhere; assignment
  UIDs are `event-assignment-<id>`, SUMMARY is `Title [Course]`, DESCRIPTION the assignment's text), or the school's address plus a personal access token
  (`/api/v1/planner/items`, which adds submission status; some schools switch the planner off with a 403, so it falls
  back to each active course's assignments and remembers that in the meta as `planner: false`). The planner has no
descriptions, so `describeNew` looks up each assignment once, when it is first offered. Canvas has no CORS for other sites, so both go through
  the Worker's `/api/canvas/feed` and `/api/canvas/api`, which allow only `.ics` feed paths and a short list of
  read-only API paths, send a `Taskbook/1.0` user agent (some school firewalls reject a request without one) and
  store nothing. A refusal comes back with what Canvas said, or `body: null` plus the page's text when it wasn't
  Canvas data, and the app's message says which. A due time of 23:59 or midnight is kept as a date only. An accepted task
  follows Canvas: a moved due date moves it unless the user moved it first (`link.due` is what Canvas last said), and
  a submission completes it once (`link.closed`). Checks every 30 minutes while open.
- **Gmail** (`src/gmail.js`): `gmail.readonly`, a restricted scope, so the Google project needs verification (and a
  CASA assessment) before anyone outside its test users can connect; until then Google shows its unverified-app
  screen. The grant is the Worker's, separate from Calendar's (`public.gmail_tokens`, same shape and rules as
  `google_tokens`), so either can go alone; `/api/gmail/start|token|disconnect`, back through the same
  `/api/gcal/callback` with the kind in the signed state, so no second redirect URI is registered. Disconnect only
  deletes the token: revoking would take Calendar's grant down with it (and disconnecting Calendar, which does revoke,
  can take Gmail's; its token call then answers 404 and gmail.js shows it disconnected). A scan reads the primary inbox's last 3 days,
  skips ids in `state.incoming.seen`, sends at most 15 new emails (1,500 characters each) to `findTasksInEmails`
  (`ai/inbox.js`), and marks them all seen. No new email, no model call; every 6 hours while open, or Check now.
  Email text is untrusted material: the prompt says to ignore instructions in it, and its tasks only ever reach
  Incoming. Never store email bodies, and never widen the scope to send or modify.

## The Worker

`worker/index.js` is the only server-side code, and exists solely so Google sign-in survives past an
hour for every user. Static assets answer first; only `/api/*` reaches it. Routes:
`POST /api/gcal/start` (→ Google consent URL, state HMAC-signed), `GET /api/gcal/callback` (code →
refresh token, stored per user), `POST /api/gcal/token` (→ short-lived access token), and
`POST /api/gcal/adopt` (takes a grant captured during Google sign-in, after checking with Google that
it works and carries all three scopes), and `POST /api/gcal/disconnect`; `POST /api/gmail/start|token|disconnect`,
the same flow for Gmail's separate grant; `POST /api/canvas/feed|api`, the read-only Canvas pass-through; `/api/push/key|subscribe|unsubscribe|schedule|test` and the every-minute cron for reminders (which also clears stale
trials once a day); and `POST /api/metrics`, `POST /api/metrics/forget`, `GET /api/metrics/rows`.
Callers authenticate with their Supabase JWT, which the Worker checks against `/auth/v1/user`.

- Secrets (`npx wrangler secret put …`, never in `wrangler.jsonc`): `GOOGLE_CLIENT_SECRET`,
  `SUPABASE_SERVICE_ROLE_KEY`, `STATE_SECRET`, `METRICS_SALT` and `METRICS_ADMINS` (usage metrics), `GEMINI_API_KEY` (the shared assistant; without it
  `/api/ai` returns 501 and everyone falls back to on-device). Vars in `wrangler.jsonc`: `GOOGLE_CLIENT_ID`,
  `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`.
- `/api/ai` pins the model and caps output tokens server-side: the browser cannot ask for an expensive
  one. The allowance is bumped atomically before the call, so two tabs can't both slip past it. A trial's is 15, and
  accounts in `METRICS_ADMINS` have none (`isOwner`; their calls are still counted).
- Needs `public.google_tokens` and `public.gmail_tokens` (`user_id` PK → `auth.users`, `refresh_token`,
  `updated_at`) with RLS on and **no policies**: only the service role touches them, so no user can read another's grant.
- Missing secrets make every `/api/*` return 501, which the front end reads as "no server" and falls
  back to the browser flow — so a fork deploys and works without configuring any of this.
- `worker` is in `.assetsignore`; without that the source would be served as a static file.

## Reminders and install

`src/reminders.js` is how Taskbook speaks up: a notification before a timed task or a time block starts
(`settings.remindBefore` minutes, 10 by default, `null` off; a task's own `t.remind` is minutes or `false`, set from
the Reminder row in its details), and a morning summary (`settings.remindDaily`, `'08:00'`, `''` off; an empty day
sends nothing). Those settings sync. Whether a device shows notifications is its own (`localStorage['taskbook.remind']`:
the off switch, what has fired, its push endpoint), because the browser's permission is.

- **Nothing is stored per reminder.** `upcoming()` works them out from the tasks each time, so every writer of
  `due` and `timeBlock` is covered. Don't add reminder calls to mutations.
- Two ways one is shown, both tagged with the reminder's key so a double replaces itself: a 20s timer while a tab is
  open (a toast if they are looking, a notification if not), and a **push from the Worker** when it is closed. Any
  signed-in device uploads the coming week (`POST /api/push/schedule`, replaced whole, 100 at most) whenever it
  changes, whether or not it shows notifications itself: the plan is made on the laptop and the phone buzzes. The
  Worker's cron (`triggers.crons`, every minute, `sendDue`) sends what has come due to the account's devices
  (`public.push_subs`) and deletes it (`public.reminders`); both tables are `worker/push.sql`, RLS on, no policies.
- `worker/push.js` is Web Push in WebCrypto alone (VAPID token, aes128gcm); `node worker/push.test.mjs` checks it
  against RFC 8291's example, so run that after touching it. Secrets `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`
  (`node worker/vapid.mjs` makes the pair). Without them `/api/push/*` answers 501 and reminders only show while
  Taskbook is open. A subscription's endpoint must be one of the real push services (`PUSH_HOSTS`), since the
  Worker posts to it.
- The first reminder a device could have earns one toast offering to turn them on, never during the guided start.
  An iPhone only allows notifications from the Home Screen app, so Settings → Reminders says that instead.
- **`sw.js`** (registered by `startReminders`) shows pushes and makes the app open offline. No build step means no
  precache list: it is network first, keeping every same-origin GET (never `/api/*`), and the page sends what it
  loaded (`warm`) so one visit is enough. Don't make it cache first: a module graph mixed from two deploys breaks.
  `manifest.webmanifest` makes it installable (`start_url` `/app`); Settings → Reminders has the Install button
  where the browser offers one. The privacy page describes what push stores; keep it in step.

## Usage metrics (optional)

Counts of what gets used, so what to improve can be decided on evidence. `src/metrics.js` buffers named counters
(`count('ask')`) and sends a batch every minute with a snapshot of general facts (`usageSnapshot` in `main.js`).
`worker/index.js` keeps a **closed list** of counter names and snapshot values (`METRIC_COUNTS`, `METRIC_SNAPSHOT`), so a
new counter means adding it there, and anything not listed is dropped. Storage is `public.metrics_daily` (`worker/metrics.sql`,
pasted into Supabase once; RLS on, no policies), **one row per account per UTC day** under `HMAC(METRICS_SALT, user id)`:
counts add up atomically in `bump_metrics`, the snapshot keeps the latest values, rows expire after 400 days.

- **Numbers only, ever.** No titles, names, prompts, email, IP, per-event timestamps or error text (an error message can
  quote a task). From Calendar, Gmail and Canvas, only whether each is connected: Google's Limited Use terms apply to the rest.
  The privacy page lists exactly what is counted; change it when `METRIC_COUNTS` or the snapshot changes in kind.
- Without the `METRICS_SALT` secret every route answers 501 and the browser goes quiet for the session, so a fork records nothing.
- `METRICS_ADMINS` (secret, comma-separated emails) says who can read rows. Those accounts have no daily limit on the shared assistant, and aren't counted: with few users the owner's own testing would swamp everyone else's.
- `settings.metrics` is the switch (Settings → General); off also deletes that account's rows (`/api/metrics/forget`). Each account is told once, after the first batch lands (`settings.metricsSeen`).
- **Visitors** (`src/visit.js`, no store imports, so the landing loads it): a browser that hasn't signed up gets a random
  id in `localStorage['taskbook.visit']` (with its first-visit day, `source` bucket and `?ref=` tag) and its counts go to
  `POST /api/visit` (no sign-in; its own closed list `VISIT_COUNTS`/`VISIT_SNAPSHOT`, counts capped at 50, other sites'
  origins and bot user agents refused) under `v.` + HMAC of the id, in the same table. `landing/track.js` counts the
  view, sections reached, 15 seconds, the hero demo finished (`lp-hero-done` from hero.js) and which button; the gate
  counts itself; the first signed-in open (`noteSignedIn` from main.js) counts `signup` (new if the account is under 30
  minutes old) against the visit and sets `taskbook.member`, after which that browser's visits aren't counted. A trial
  stays a visitor (`trial_start`, `trial_planned`, `save_shown`, `save_google|email`) until saving it counts `signup`
  and `trial_saved`; the dashboard's table by first-visit week is the before and after of that change. The id is
  **never sent with an account**: the dashboard's funnel past "Created an account" comes from the accounts made in the
  same range, and must stay that way. GPC, Do Not Track and the privacy page's "Stop counting this browser"
  (`taskbook.nocount`) switch visit counting off. Country comes from `request.cf.country`; the IP is never stored.
- **Asking, as numbers.** `ui/nps.js`: one question per account, how likely to recommend Taskbook (0 to 10, `nps_N`), on
  its third day of use (`settings.activeDays`), never during the guided start or with counting off (`counting()`), ended for
  good by an answer or a dismissal, shown three times at most if ignored. `rateRow` in aipanel.js: "Useful?" under the latest
  answer only, counted per kind (`fb_up_ask`, `fb_down_timeblock`…; commands carry `m.cmd`), a thumbs-down then offers four
  fixed reasons (`fb_why_*`). Both keep the numbers-only rule: no free-text box, because text is what can't be kept.
- `/metrics` (`metrics.html`, `src/dashboard/`) is a standalone page that reads the rows and adds them up in the browser
  (`report.js`, pure, so a Worker's CPU limit never matters), organised by the decision each number informs. It must never import a store-backed module, for the landing page's reason.

## Deploy

Cloudflare Workers static assets plus the Worker above. Live at <https://taskbook.me>; the Worker
302-redirects its `*.workers.dev` hostname there so sign-ins and browser storage never split across two
addresses. The Worker is named **`taskbook`** in account `vtcjoshua@gmail.com` — `wrangler.jsonc` must
match, or a deploy creates a second, unconfigured Worker.

- Build command: empty. Deploy command: `npx wrangler deploy`. Manual deploy: the same command locally.
- `privacy.html` is served at `/privacy` (Cloudflare strips `.html`) and is what Google's OAuth
  verification points at. Google, Supabase and the OAuth client all need `taskbook.me` registered:
  JS origin, redirect URI `/api/gcal/callback`, Supabase Site URL and redirect list.
- `wrangler.jsonc` serves the repo root; `.assetsignore` keeps `node_modules`, `README.md`, `serve.mjs`
  and the config files from being published. **A missing `wrangler.jsonc` makes Wrangler self-configure on
  the build server and upload `node_modules`, which fails on the 25 MiB per-file limit.**

## The landing page

`/` is a marketing page (`index.html`, `src/landing/`, `styles/landing.css`); the app is `app.html`, served
at `/app` (Cloudflare drops `.html`; `serve.mjs` does the same locally). Only a Supabase session in
`localStorage` counts as signed in. An inline script in the landing's `<head>` sends signed-in users to
`/app` and passes on any sign-in or calendar callback that lands on `/`; `/?home` shows the page anyway,
so links from the app and privacy page to the landing use it. A matching script in `app.html` sends anyone
not signed in back to `/`, unless they asked to sign in (`/app?signin`, where Sign in goes)
or a trial (`/app?try`, where Get started goes), or a sign-in is coming back: new visitors meet the landing page, never
the gate cold.

- **The landing must never import a store-backed module** (`store.js`, `sync.js`, anything in `ui/` but
  `motion.js`): loading one would run `save()` and could overwrite a visitor's tasks. Its close-ups are
  the app's real CSS on DOM that `src/landing/kit.js` builds to match the app's markup; when a component's
  markup or class names change in the app, change `kit.js` with it or the page drifts.
- Every value shown (counts, durations, schedules, parser pills) was taken from the app run against the
  demo workspace (`seed()` in `seed.js`; `taskbook.demo()` in the console loads it and `taskbook.clear()` empties it, since new accounts start
  with an empty Inbox), and every string is the app's own. Keep it that way: the page promises what the app does.
- **The hero is Assist's everyday work, not one use of it** (`landing/hero.js`; the user asked for it to stop
  being centred on planning a week). A syllabus PDF is dropped on Assist in a project's **list** with "Add the
  assignments to Biology"; anything from a file waits for a yes, so a Proposed card comes back, Apply puts the tasks in
  the list, and `/breakdown` (picked from the / menu) opens the biggest one's steps beneath it. Below 900px it is the
  panel alone. The reply sentences and steps are a model's; the cards, their lines, the breakdown sentence and every
  row are the app's, so a change to `describe()`, `runBreakdown`'s sentence or a row's markup means changing it here.
- **Time-blocking is section 01, Plan your week** (`landing/week.js`, the old hero): a brain dump, two questions,
  and Auto time-block filling next week's calendar, as the app's whole window on a clock like the hero. Its blocks
  are `planSchedule` run on that week with those busy times, so a scheduler change means re-running it and updating
  `PLAN`. Undo comes next.
- `engine.js` drives everything from scroll: a pinned section's progress is how far through its height you
  are; below 900px nothing pins and each demo plays once on a clock as it arrives (the hero plays on a clock at
  every width once most of it is on screen, and again when it comes back); with reduced motion
  everything is drawn finished, so no scene may end on a half-faded state. Demos are `aria-hidden` and
  `inert`.
- Page copy has no em dashes. `privacy.html` shares `landing.css` (top bar, type, footer), and its claims
  were checked against the code: change it when the data handling changes, and its date with it. It loads
  `landing/privacy.js` for its own visit count and the "Stop counting this browser" switch.
- `landing/og.jpg` is the share image: the headline over the hero's finished demo, rendered at 1200×630 from the
  page itself with reduced motion (top bar, eyebrow, lede and buttons hidden; the headline at 52px on one line).
  Re-render it when the hero changes. `design/` (the designer's
  handoff) is local only: not committed, and kept out of a manual deploy by `.assetsignore`.
- `video/` is the ad: a Remotion project, and the one place with npm dependencies. It is only for rendering and
  is kept out of the deploy by `.assetsignore`. It draws with `kit.js` and the app's CSS and tells `week.js`'s story, then `/breakdown` in a project's list (`video/src/Breakdown.jsx`, so `runBreakdown`'s sentence and card are copied there too),
  so a change to either means re-rendering it, and a change to week.js's data means copying it into `video/src/AppStory.jsx`.
  It is cut to a 120 BPM beat grid (`video/src/timeline.mjs`) that `video/scripts/music.mjs` also reads to synthesize the soundtrack.

## The Mac app

`../Taskbook_mac` is a native SwiftUI app on the same account: it signs in to the same Supabase project (PKCE,
returning to `taskbook://auth`, which must stay in Supabase's Redirect URLs), reads and writes the same
`taskbooks.data` blob by the same sync rules, stores Assist threads in the same message shape, and calls
`/api/ai`. It keeps the blob as a JSON tree, so fields it doesn't model survive its saves. Three things here are
copied there and have to be carried over when they change:

- `SYSTEM` and `SCHEMA` in `ai/chat.js` → its `Prompts.swift` (generated; the script is in its `CLAUDE.md`).
- `nlp.js` and `recur.js` → its Swift ports, checked against fixtures made by running these files
  (`node Tests/Fixtures/generate.mjs ../Taskbook_web` there, then its tests).
- The shape of a task, a project, a section, a thread message and an action, and the rules in `sync.js`
  and `chat.js` (`sanitize`, `needsApproval`, `applyActions`). Changing what a field means, rather than adding
  one, breaks the Mac app's reading of every account.

## UI conventions

The look follows the v4 design handoff: warm "paper" in light, warm "night paper" in dark, lime as the
one signature. An earlier version was rejected as "vibecoded", so hold this line:

- **Tokens live in `styles/tokens.css`** (`--tb-*`), with a bridge block mapping them onto the semantic
  names the components use (`--ink-1`, `--line`, `--surface`, `--accent`…). Retune there, not in
  component rules, and never hard-code a colour.
- **Lime (`--tb-accent` / `--accent-fill`) is a FILL only** — logo, Send, the AI badge, a highlighted
  phrase, Add task in light. Accent as text, icon or border is `--tb-accent-text` (`--accent`): dark
  olive on paper, soft lime at night. Never lime text on a light background. In dark, lime is reserved
  for AI moments: Add task goes off-white and counts go neutral.
- **The mark** (`logo/`, `logoMark()` in util.js): two ruled lines broken by a cut-out holding a check,
  on a 24-unit grid; below 24px it switches to its own 16-unit small cut (the favicon). Two colours
  only — ink tile and lime bars on paper, reversed at night via `--tb-logo-tile` / `--tb-logo-ink` — and
  the cut-out always takes the tile colour. Don't redraw, recolour, centre the cut-out or add effects.
  `logo/app-icon.png` is full-bleed because iOS applies its own corner mask (it ignores SVG touch icons).
- `--tb-red` is for overdue and destructive, `--tb-amber` for deadlines. Priority tints the checkbox
  border (red/amber/blue) and nothing else.
- A due date is coloured by how near it is, Todoist's scheme, which the user asked for: red once it has passed,
  green today, orange tomorrow, purple for the rest of the week (exactly the days `fmtDate` names by weekday),
  no colour further out, and none on a finished task. `dateTone()` in util.js says which, an element carries it as
  `data-tone`, and the colours are `--date-*` in tokens.css. Rows, board cards, quick add, the details panel,
  Incoming and the date picker's icons all use it; a new place that shows a task's date should too.
- Fonts are **self-hosted** in `/fonts` (no third-party request, works offline): Bricolage Grotesque
  800/700 for page titles and the wordmark, Schibsted Grotesk for UI, JetBrains Mono for `/commands`,
  keyboard hints and the before→after labels on change cards.
- Hairline 1px borders instead of shadows; shadows only under things that float (menus, dialogs).
  4px/8px spacing grid. Hover and focus are gentle colour shifts, never layout pops.
- Avoid: gradients, glows, glassmorphism, emoji, sparkles, colored left-border cards.
- Style with classes in `styles/app.css`. Inline `style:` objects are reserved for data-driven values
  (chart heights, colour swatches, grid spans).
- Reuse the primitives in `ui/shell.js` (`modal`, `menu`, `toast`, `confirmDialog`, `segmented`, `ring`)
  and the pickers in `ui/pickers.js` rather than building new ones.

### Motion and redraws

Every render rebuilds the DOM, so two things have to be carried across it on purpose:

- **Fields and scroll.** A field built with `keep(node, key)` (util.js) keeps focus, caret and unsaved
  text through a redraw; an element with `data-scroll="<key>"` keeps its scroll. Blur never fires on a
  removed node, so an unkept field silently loses what was typed when a background sync lands. Any new
  text field inside a re-rendered view needs `keep`. The inline composer goes further: `addRow` hands the
  live node back to the next render, which is why Enter can add a task and leave you ready for the next.
- **Motion** lives in `ui/motion.js`, with no library. Wrap a mutation that moves things in a list in
  `flip(() => { mutate(); flush(); })` — elements opt in with a stable `data-flip` key — and things
  glide, appear and fade out instead of teleporting. Panels and menus enter with `enter()` and leave
  with `leave()`; their exits are CSS transitions (`.entering` / `.leaving`), never keyframes, so
  reopening mid-exit reverses from where it is. Easing is a real spring (`SPRING`, also `--spring` in
  CSS): critically damped for chrome, a touch of overshoot only for something dropped.
- Completing goes through `completeTask()` in task.js (fill on press, a 420ms beat, then the list
  closes up; a second press inside the beat cancels). Deleting goes through `removeTask()`.
- Drags track the pointer 1:1 and settle on release; past a limit they rubber-band (`rubber()`).
- **Moving a task goes through `ui/drag.js`, never the browser's drag and drop** (the user found that janky and
  cheap, and asked for Todoist's feel): press and travel 5px (or hold 280ms on touch) and the task lifts out as a
  solid copy with the one shadow (`.lifted.up`), held where it was grabbed; it leaves a slot (`.drag-ph`, `--press`)
  that moves to where it would land while everything it displaces slides (`[data-flip]`, `SPRING.quick`); letting go
  settles the copy into the slot (`SPRING.land`) and only then writes the change inside `flip()`, so the redraw lands
  where the eye already is. Esc glides it home. The slot is placed by the carried card's middle against the other
  items measured as if the slot weren't there, which is what stops it oscillating. Targets register themselves:
  `sortable(area, body, {accepts, reorder, commit})` for lists with a position (sections, board columns, sub-tasks;
  `dropFor` in views.js says what each list group means), `dropZone(node, {accepts, drop})` for things dropped onto
  (sidebar projects, calendar slots). A task put down stays where it was put down: in Today and Upcoming (list and
  board) a day keeps a hand order (`t.dayOrder = {date, i}`, `setDayOrder`/`dayRank` in store.js, `byDay`/`intoDay`
  in views.js), which wins over time and priority and lapses when the date changes; re-sorting a dropped card was
  the bug the user called unintuitive. Items are `[data-drag-item]` children of a body; a parent with open sub-tasks
  moves as its `.twrap`. Renders wait while a drag is on (`dragLock` in `main.js`). The landing's board demo plays
  the same sequence, so change `landing/board.js` with it.
- Menus close on an outside **pointer-down**. Listening for the outside click closed any menu whose
  button didn't stop propagation, on the click that opened it.

### Assist panel

No tabs: it is one conversation. A question goes to `ai/chat.js`; a `/` command (`/brief`, `/breakdown`,
`/review`, `/timeblock`, `/extract`, `/week`, defined in `ui/commands.js`) **runs on Enter** and answers
with a change card — `from → to`, three examples, `+ N more`, **Show all** and **Undo**. Show all swaps
the preview for per-item editing. Every bulk change must be undoable, and a card carries its own inverse
(`{created, before}`) rather than relying on the global snapshot stack, which can only unwind the most
recent change. `openAI(name, ctx)` still accepts the old tab names — `ALIASES` maps them onto commands,
so existing call sites keep working.

When an answer arrives the thread scrolls to put its question at the top, so a long report reads downward;
`draw('end')` is only for the thinking dots, and a card's own buttons leave the scroll alone. **Every plan-review
finding carries a one-click fix** (`fix` descriptors resolved by `applyFix` in `engine.js`): the model's own
findings suggest theirs as actions held to Ask's closed set, minus deletions, and a card that has been fixed or
dismissed says so for the rest of the session. A new kind of finding needs a fix too, even if it only opens the
place to change it.

**Picking a command is a two-step.** The menu narrows as you type (a letter or two matches only the
command itself; three or more also reach its title and description). Tab, Enter or a click locks the top
match in as a **lime-outlined chip** — typing `/brief` in full and pressing space does the same — and the
menu closes. What you type next is **context**, and Enter then runs the command with it. Esc or
backspace against the chip takes it off. Otherwise Esc closes the panel, even mid-sentence (the panel's fields
keep keys from the global shortcuts, so they handle Esc themselves), and the draft comes back on reopening.

**Context is not decoration: every command reads it**, and `COMMANDS[].arg` says what it reads.
`/brief tomorrow` moves the day (which is why `dailyPlan` takes a day and words its own headings from
it), `/breakdown <task name> into 5 steps` finds the task and sizes the split, `/review`, `/timeblock`
and `/extract` take a project (bare name or `#Project`), an `@label`, `overdue`, `inbox`, `p1`, a task
name or a window ("next 3 days", "this week"), and `/week` takes "last week". The helpers that read all
this live together at the top of `commands.js`. Whatever a command cannot place comes back as `note` and
is shown under the reply — a context that quietly does nothing is worse than no context at all, so a new
command must either use the words after it or say that it didn't.

Code style: 2-space indent, semicolons, single quotes, no semicolon-free lines; each module opens with a
banner comment saying what it is. Comments explain *why* (see the rAF/timer note in `store.js`), not what.
