# Proposal: Outlook and Microsoft 365 calendars

**Status:** proposed, not built. **Touches:** a new `src/mscal.js`, `worker/index.js` (`/api/mscal/*`), a new
`public.ms_tokens` table, `src/ai/schedule.js` (`busyOn`), Settings → Calendar.

## Problem

Many workplaces and universities run on Microsoft 365. For those users, `/timeblock` can't see their meetings, so
it books over them, and their blocks never appear on the calendar they actually look at. Google Calendar support
covers only half of the people the scheduler is for.

## Goals

Match the Google integration feature for feature, under the same constraints:

1. Read **busy times only**, never event contents.
2. Write blocks to a calendar Taskbook creates for itself.
3. Pull moves and deletions of those blocks back.
4. Connect once; the Worker holds the refresh token.
5. Google and Microsoft can both be connected; busy times merge.

## Design

### Scopes (Microsoft Graph, delegated)

| Scope | Why |
|---|---|
| `Calendars.ReadBasic` | Free/busy through `POST /me/calendar/getSchedule` and calendar names, **without** subjects, bodies or attendees |
| `Calendars.ReadWrite` | Create and update events in the Taskbook calendar. Graph has no app-created-only scope, so this is broader than Google's `calendar.app.created`. The client only ever writes to the calendar whose id it created and stored. |
| `offline_access` | A refresh token, held by the Worker |

The scope gap is a real difference from Google, and the privacy page must say so plainly. Each scope's exact
coverage should be confirmed against Graph's permissions reference before building.

### Flow

The same three-route shape as Google: `/api/mscal/start` (consent URL with HMAC-signed state), the shared callback
with `kind: 'mscal'` in the state, and `/api/mscal/token`. The refresh token lives in `public.ms_tokens` (RLS on, no
policies), and the client id and secret are Worker secrets. As with Google, a missing secret returns 501, so a fork
is unaffected.

### Sync

`mscal.js` mirrors `gcal.js`:

- **Write:** the same set diff of wanted blocks against `t.mscal` (last-synced events), with pairing by identical
  times, then moves, then create/delete.
- **Pull:** Graph's delta query on the Taskbook calendar (`/me/calendars/{id}/events/delta`) instead of Google's
  sync token. Moves and deletions update blocks; our own writes are echoes.
- **Busy:** `getSchedule` for the next 21 days, cached 15 minutes, merged into `busyOn(day)` with Google's.
- **Polling:** the same back-off steps (1 → 3 → 10 → 30 min), reset by a local save or tab focus.

### UI

Settings → Calendar becomes two cards, Google and Microsoft, each with Connect and Disconnect, "Calendars to read"
and "Timed tasks". The calendar view's busy shading doesn't say which calendar a span came from, since it never
knows more than "busy".

## Testing

- `fakeHost('graph.microsoft.com', …)` in the browser harness, with the same tests as Google's: a block written, a
  move pulled back, a deletion pulled back, busy times shaping `/timeblock`.
- Worker tests: the start route rejects unsigned state, and missing secrets give 501.

## Alternatives considered

| Option | Why not |
|---|---|
| An ICS subscription URL for busy times | Read-only, no write-back, often hours stale, and the URL is a secret users would have to paste. |
| A CalDAV bridge | Microsoft 365 doesn't offer CalDAV. |
| A unified calendar API vendor | A third party in the data path for every user's calendar, and a cost per user. |

## Open questions

- Is `Calendars.ReadWrite` acceptable to the people who would use this, given it is broader than Google's scope?
  An option is a read-only mode (busy times only, no write-back) that needs only `Calendars.ReadBasic`.
