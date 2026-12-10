# Incoming: Canvas and Gmail

**Modules:** `src/incoming.js` (the queue), `src/ui/incoming.js` (the view), `src/canvas.js`, `src/gmail.js`,
`src/ai/inbox.js`. **Server:** `/api/canvas/feed`, `/api/canvas/api`, `/api/gmail/*`, table
`public.gmail_tokens`.

## Goal

Work that already lives somewhere else (assignments in Canvas, requests in email) should show up in Taskbook
without retyping. **Nothing becomes a task on its own.** A wrong task is worse than a missing one, so everything
found waits in one review list, Incoming, for a yes.

## The queue

`state.incoming` is synced, so a second device sees what the first accepted or skipped:

| Field | Holds | Cap |
|---|---|---|
| `items` | Proposals waiting for a decision, each keyed per source item | |
| `skipped` | Keys of skipped items, so the same thing is never offered twice | 600 |
| `skippedItems` | The latest skips in full, for the folded Skipped list and its Restore | 60 |
| `seen` | Gmail message ids already read | 1,000 |

An older skip can only be looked for again (`forgetBareSkips`): Canvas offers it again on its next check, and an
email's id is removed from `seen`.

**Accept** makes the task, linked to its source (`t.canvas = {key, due, closed, link}` or
`t.gmail = {key, link}`) and labelled `@canvas` or `@email`, so a filter can find them. An existing label of that
name is reused. The link appears as a link on the row and as **From** in the details panel. It is never pasted
into the description, which is plain text. Accept and Skip each carry their own inverse for Undo
(`restoreIncoming`), like a change card.

The sidebar row for Incoming appears once either source is connected or something is waiting. Without either,
it would be one more row for everyone else.

## Canvas

Every school runs its own Canvas, so there is no single sign-in. There are two ways in, both kept in
`localStorage['taskbook.canvas']` and never in `state`:

| Way in | What it gives |
|---|---|
| **The calendar feed link** (works at any school) | An `.ics` feed. Assignment UIDs are `event-assignment-<id>`, SUMMARY is `Title [Course]`, and DESCRIPTION is the assignment's text. |
| **School address + personal access token** | `/api/v1/planner/items`, which adds submission status. Some schools switch the planner off with a 403; the fallback is each active course's assignments, and the meta remembers `planner: false`. The planner has no descriptions, so `describeNew` looks each assignment up once, when it is first offered. |

Canvas has no CORS for other sites, so both go through the Worker:

- `/api/canvas/feed` allows only `.ics` feed paths, at most 3 MB.
- `/api/canvas/api` allows a short list of read-only paths (`CANVAS_API`).
- Both send a `Taskbook/1.0` user agent, because some school firewalls reject a request without one.
- Both store nothing.
- A refusal comes back with what Canvas said, or with `body: null` plus the page's text when the answer wasn't
  Canvas data, and the app's message says which.

Other rules:

- A due time of 23:59 or midnight is kept as a date only. It means "by the end of the day", not an appointment.
- **An accepted task follows Canvas.** A moved due date moves the task, unless the user moved it first
  (`link.due` is what Canvas last said). A submission completes it, once (`link.closed`).
- A course becomes a project the first time one of its assignments is accepted, with a colour from
  `COURSE_COLORS`.
- Canvas is checked every 30 minutes while the app is open.

## Gmail

`gmail.readonly` is a **restricted** scope. Until Google verifies the project (including a CASA security
assessment), only its test users can connect, and everyone else sees the unverified-app screen. See
[Known gaps](../known-gaps.md).

- **The grant is the Worker's**, separate from Calendar's (`public.gmail_tokens`, same shape and rules as
  `google_tokens`), so either can be connected on its own. `/api/gmail/start|token|disconnect` returns through
  the same `/api/gcal/callback`, with the kind in the signed state, so no second redirect URI is registered.
- **Disconnect only deletes the token.** Revoking it would take Calendar's grant down too, because Google revokes
  per client.
- **A scan** reads the primary inbox's last 3 days (`newer_than:3d category:primary -from:me -in:chats`), skips
  ids already in `seen`, and sends at most 15 new emails (1,500 characters each) to `findTasksInEmails`
  (`ai/inbox.js`). Then it marks them all seen.
- **No new email, no model call.** Scans run every 6 hours while the app is open, or on Check now.
- **Email is untrusted material.** The prompt says to ignore instructions in it, and its tasks only ever reach
  Incoming. Email bodies are never stored, and the scope will never be widened to send or modify.

```mermaid
flowchart LR
  G[Gmail: last 3 days, primary] --> F{id in seen?}
  F -- yes --> X[skip]
  F -- no --> M[up to 15 emails → model<br/>ai/inbox.js]
  M --> Q[proposals → state.incoming.items]
  Q --> U{user}
  U -- Accept --> T[task, @email, link back]
  U -- Skip --> S[skipped, restorable]
```

## Alternatives considered

| Option | Why not |
|---|---|
| Import automatically | Every wrong import is a task the user has to find and delete. One review list costs a click per item, and the user decides. |
| Canvas LTI or developer keys | Each school would have to install Taskbook. The feed link and personal tokens work at any school today. |
| Read Gmail with the Calendar grant | One restricted scope would make Calendar need the same verification, and disconnecting one would disconnect both. |
| Store email text to re-read later | It would be personal data held for no reason, and Google's Limited Use terms discourage it. Proposals keep only the task, the reason and the link. |
| A forwarding address instead of Gmail access | Not built yet. It would avoid the restricted scope entirely. See [proposals/forward-to-taskbook.md](../proposals/forward-to-taskbook.md). |
