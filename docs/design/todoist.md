# Todoist mirror

**Module:** `src/todoist.js`. **Settings:** Settings → Todoist. **API:** Todoist unified API v1, Sync endpoint
(`POST https://api.todoist.com/api/v1/sync`, form-encoded, at most 100 commands a request). REST v2 has been shut
down (HTTP 410), so ignore examples that use it.

## Goal

Someone moving from Todoist, or living in both, picks projects in Settings and those projects stay in step
**both ways**. Edit in either app and the other catches up. Taskbook doesn't have to be the only app they use.

## How it works

Each pass **pulls, then pushes**. It runs on these occasions:

- after a save (`onSave`, debounced 2 s);
- every 30 s while the tab is open;
- when the tab becomes visible again;
- once on load, so a closed app catches up.

A pass waits for `sync.ready`. A second device would otherwise push a copy that is about to be replaced by the
account's.

```mermaid
flowchart LR
  A[pullChanges<br/>incremental by syncToken] --> B{each Todoist item}
  B -- matches link fingerprint --> X[our own echo: ignore]
  B -- local unsent edit --> Y[local wins: skip]
  B -- otherwise --> Z[apply Todoist's version]
  Z --> P[push: diff every mirrored task<br/>against its link fingerprint]
  Y --> P
  X --> P
  P --> C[batched commands, max 100 per request]
```

### Change detection is a diff, not hooks

Every mirrored task, project and section carries a `todoist` link:

| Field (tasks) | Meaning |
|---|---|
| `id` | The Todoist id |
| `h` | Fingerprint of the fields Todoist last got (`hash(fieldsOf(t))`) |
| `hd`, `loc` | Fingerprints of the due date and of the location (project, section, parent) |
| `done` | The completion state last sent |
| `at` | When a recurring completion was last logged, so it isn't closed back |
| `gone` | Todoist deleted it and an update then failed |

Links live in `state`, so they sync through Supabase and a second device doesn't create duplicates. The
per-device `known` map (Taskbook id → Todoist id) in `localStorage['taskbook.todoist']` is how a deletion is
detected: an id that was known and is no longer in `state`.

Because detection is a diff, **anything that changes tasks is picked up automatically**: the UI, Assist, a sync
from another device. Don't add Todoist calls to mutations.

### Conflicts

An unsent local edit (`hash(fieldsOf(t)) !== link.h`) wins. Otherwise Todoist's version is applied. Anything that
matches the fingerprint is our own echo. `meta.since` is the starting line: Todoist tasks older than the
connection are never imported.

### Mapping

| Taskbook | Todoist | Note |
|---|---|---|
| priority 1 (highest) | `priority: 4` | Inverted. |
| `due.date` + `due.time` | `due.date` as floating `YYYY-MM-DDTHH:MM:SS` | No zone, the same as Taskbook. |
| `due.recurring` | `due.string` | Todoist parses the rule itself. |
| `duration` | `duration` in minutes | Sent only for timed tasks. Todoist ignores it otherwise. |
| colour names | Todoist's palette (`COLOR`) | |
| completing a recurring task | `item_close` | Advances Todoist's copy. The date change is skipped, because Taskbook has already moved its own. |

A recurring task completed in Todoist arrives as a jump in its date. It is logged here as a completion, so
streaks stay honest, and `link.at` is set so it isn't closed back.

## Safety

- **More than 3 deletions** in either direction in one pass asks first.
- The token is the user's personal API token, kept in `localStorage['taskbook.todoist']` and **never in
  `state`**, so it can't reach the cloud copy.
- A 401 or 403 stops the mirror with one toast ("the API token was rejected") instead of retrying.

## Alternatives considered

| Option | Why not |
|---|---|
| OAuth with Todoist | It needs a registered app with a client secret and a server-side token exchange. A personal token pasted once is simpler, and Todoist's CORS allows calling the API straight from the browser. |
| Webhooks | They need a public endpoint and per-user storage on the server. Incremental sync tokens with a 30 s poll are cheap, and catch up after the app was closed. |
| Hooking every mutation | Every new way of changing a task would need remembering. A diff covers them all. |
| One-way mirror (Taskbook → Todoist) | This was the first version. People kept editing on their phones in Todoist, and those edits were overwritten. |
