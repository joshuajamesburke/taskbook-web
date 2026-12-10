# Known gaps: how it is supposed to work vs. how it does

Most of Taskbook does what its design docs say. This page lists the places where it doesn't, or only partly,
with the intended behaviour, the actual behaviour, and what would close the gap. Each item that lives in code is
marked there with a `TODO` that points back here.

| # | Area | Severity |
|---|---|---|
| 1 | Two open devices can overwrite each other | High: can lose edits |
| 2 | Push reminders stop 7 days after the last open | Medium |
| 3 | Undo history doesn't survive a reload | Low |
| 4 | Gmail is limited to test users | Medium: blocks a feature for most people |
| 5 | The Mac app lags behind Assist's question types | Medium |
| 6 | Assist in your own words needs a model | Low, by design |
| 7 | Time zones aren't modelled | Low |
| 8 | The landing page's demo is copied by hand | Low |
| 9 | `smartSort` is a setting nothing reads | Trivial |
| 10 | Failed shared calls still use the allowance | Low, by design |
| 11 | Reopened briefs show today's data | Low, by design |

## 1. Two open devices can overwrite each other

- **Intended** ([Accounts and sync](design/sync-and-accounts.md), goal 3): never overwrite either side silently.
- **Actual:** the first sign-in on a browser that has work of its own asks which copy wins. After that, sync is
  whole-blob, last writer wins. If two devices are both open and both edit before either has pulled, the second
  upload replaces the first device's edits in the cloud. The window is small, because uploads follow edits within
  1.5 s and a tab pulls when it becomes visible, but it exists.
- **To close it:** a field-level merge with per-field timestamps, plus a check of `updated_at` before writing.
  Designed in [proposals/sync-merge.md](proposals/sync-merge.md).
- **Code:** `TODO(sync-merge)` in `src/sync.js`.

## 2. Push reminders stop 7 days after the last open

- **Intended** ([Reminders](design/reminders.md), goal 2): reminders arrive with every Taskbook tab closed.
- **Actual:** the Worker only knows what a device uploaded, and a device uploads the **next 7 days**
  (`HORIZON_DAYS`). Someone who doesn't open Taskbook on any device for over a week stops getting reminders until
  they do. Recurring tasks are expanded only to their next occurrence for the same reason.
- **To close it:** have the Worker work reminders out from the synced blob itself (it can read `taskbooks` with
  the service role), or upload a longer horizon with recurrence expanded.
- **Code:** `TODO(reminders-horizon)` in `src/reminders.js`.

## 3. Undo history doesn't survive a reload

- **Intended** ([UI conventions](ui/interactions.md#undo)): every destructive or bulk change can be undone.
- **Actual:** true within a session. The `⌘Z` snapshot stack (60 entries) is in memory only, so after a reload
  `⌘Z` says "Nothing to undo". Assist's change cards and Incoming's Accept and Skip keep their own inverse in the
  saved thread, so those can still be undone later. Snapshots also cover tasks, projects, sections, labels and
  filters, but not settings, memory or the Incoming queue, which have their own undo paths.
- **To close it:** persisting snapshots would grow the saved blob quickly. A bounded, per-device undo log in
  `sessionStorage` would survive a reload without syncing.
- **Code:** `TODO(undo-persist)` in `src/store.js`.

## 4. Gmail is limited to test users

- **Intended:** anyone can connect Gmail and get email to-dos in Incoming.
- **Actual:** `gmail.readonly` is a restricted scope. Until Google verifies the project, including a CASA security
  assessment, only listed test users can connect. Everyone else sees Google's unverified-app warning.
- **To close it:** complete verification, or offer a path that needs no restricted scope:
  [proposals/forward-to-taskbook.md](proposals/forward-to-taskbook.md).

## 5. The Mac app lags behind Assist's question types

- **Intended:** the Mac app is the same product as the web, and the web is the reference.
- **Actual:** the Mac's prompts are regenerated, so the model may send `input: 'text' | 'file'` questions and an
  `unsure` list. The Mac shows every question the same way (options plus a one-line field), can't take a file as
  an answer, and doesn't hold actions back when the model plans despite its doubts.
- **To close it:** [proposals/mac-assist-questions.md](proposals/mac-assist-questions.md).
- **Code:** `TODO(mac-questions)` in `src/ai/chat.js`, beside the fields the Mac doesn't read yet.

## 6. Assist in your own words needs a model

- **Intended:** Assist works offline.
- **Actual:** the six `/` commands work offline through the on-device engine. Asking in your own words needs a
  model, so without one Ask replies "Questions in your own words need a model. Sign in, or add your own key in
  Settings → Assistant. The `/` commands work without one." Questions, `unsure`, memory and Think harder are part
  of that path. Voice needs the browser's speech service, which is online in most browsers. This is a deliberate
  priority: new assistant capability goes to the model path, and the on-device engine is kept working rather than
  extended.

## 7. Time zones aren't modelled

- **Intended:** not specified.
- **Actual:** dates and times are floating local values (`YYYY-MM-DD`, `HH:MM`): 9 AM means 9 AM wherever the
  device is. That suits a task list, and matches Todoist. Google Calendar events are written with the browser's
  zone, however. Using Taskbook on two devices set to different time zones at the same time hasn't been tested.
- **To close it:** decide the intended behaviour first (most likely: floating for tasks, zoned for blocks written
  to Google), then test it.

## 8. The landing page's demo is copied by hand

- **Intended** ([Landing](design/landing.md)): every value on the page is what the app does.
- **Actual:** the Plan your week section's time blocks (`PLAN` in `src/landing/week.js`) are `planSchedule`'s output pasted in. A
  change to the scheduler doesn't update them, so the page can drift until someone re-runs it.
- **To close it:** a unit test that runs `planSchedule` on that section's week and compares it with `PLAN`, so drift
  fails the build.
- **Code:** `TODO(hero-plan)` in `src/landing/week.js`.

## 9. `smartSort` is a setting nothing reads

- **Actual:** `DEFAULT_SETTINGS.smartSort` exists and is saved on every account, but no code reads it. Smart
  ordering is the Sort menu's "Smart (urgency)" option.
- **To close it:** stop writing it. It must stay readable, because the Mac app keeps unknown fields, but nothing
  needs to set it.
- **Code:** `TODO(smartSort)` in `src/store.js`.

## 10. Failed shared calls still use the allowance

- **Actual, by design:** the Worker counts a call *before* making it, so two tabs can't both get past the limit. A
  call that then fails still uses one of the 25.
- **Possible improvement:** refund the count when the model returns an error. That needs a second atomic
  operation, and gives up a little of the guarantee.

## 11. Reopened briefs show today's data

- **Actual, by design:** the rich output of a command (the brief, the plan review) is rebuilt when a thread is
  reopened, never stored. A brief from last Monday, reopened today, shows today's tasks under Monday's request.
  Storing it would put large, stale content into the synced blob.
- **Possible improvement:** label a rebuilt report "as of now" when its thread is older than a day.
