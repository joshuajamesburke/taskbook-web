# Google Calendar

**Modules:** `src/gcal.js`, `src/google.js`. **Server:** `worker/index.js` (`/api/gcal/*`), table
`public.google_tokens`. **Settings:** Settings → Calendar.

## Goals

1. Time blocks appear on the calendar people already look at, and moving one there moves it here.
2. The scheduler plans around meetings, so `/timeblock` never books over one.
3. **The narrowest access Google offers.** Taskbook never reads what is in anyone's events.
4. Connect once and never reconnect.

## Scopes

| Scope | Used for |
|---|---|
| `calendar.app.created` | Create, edit and delete events, but only in calendars this app made (the "Taskbook" calendar) |
| `calendar.freebusy` | When the user is busy, across their calendars |
| `calendar.calendarlist.readonly` | Calendar *names*, so shared and work calendars can be included. Reading only the primary one was why nothing showed up for many people. |

**Event contents are never requested.** The UI says "Busy", and the cache holds start and end times only. The
user asked for busy-only twice. Don't "improve" this by reading events.

## Two ways to hold a grant

```mermaid
sequenceDiagram
  participant B as Browser (gcal.js)
  participant W as Worker
  participant G as Google
  participant DB as google_tokens
  Note over B,G: Preferred: the Worker holds a refresh token
  B->>W: POST /api/gcal/start (Supabase JWT)
  W-->>B: consent URL, state HMAC-signed, 10 min TTL
  B->>G: consent
  G->>W: GET /api/gcal/callback?code&state
  W->>G: exchange code → refresh token
  W->>DB: upsert (user_id, refresh_token)
  B->>W: POST /api/gcal/token
  W->>G: refresh → access token (1 h)
  W-->>B: access token
  B->>G: Calendar API calls, direct
```

- **Preferred.** The Worker keeps the refresh token per user, so a signed-in user connects once. Signing in with
  Google can carry the calendar grant too: `onGoogleGrant()` posts the one-time `provider_refresh_token` to
  `/api/gcal/adopt`. The Worker checks with Google that it works and carries all three scopes before storing it.
  Google withholds that token on a repeat grant, so the Calendar tab's own Connect flow is the fallback.
- **Fallback** (signed out, or a fork without the Worker configured). Google Identity Services gives a one-hour
  token in the browser. `armRenewal()` borrows the user's next click to renew silently, with a Reconnect toast
  behind it. `preloadGis()` runs when the Settings tab opens, so that click isn't spent loading a script.

`APP_CLIENT_ID` is the app's own OAuth client id and is public, like the Supabase key. With it filled in, nobody
ever sees Google Cloud Console. `settings.gcalClientId` is only for forks on another domain.

## Writing blocks: identity is a set diff

Every writer (the scheduler, a drag on the calendar, Assist) replaces `t.timeBlock` wholesale, so blocks have no
stable ids. Instead, `t.gcal` holds the last-synced events `{id, start, end, s}`, and each pass pairs the wanted
blocks with them:

1. same start and end → unchanged;
2. leftovers paired in order → a move (PATCH);
3. what remains → create or delete.

Pulling matches an event back to its block through `t.gcal`, so Taskbook's own writes are recognised as echoes. A
move made in Google updates the block. A deletion made in Google removes it.

- A task with a due time and no sessions syncs as **its own event** (`gcalTimedTasks`). Its `t.gcal` entry is
  marked `due: true`, so a move in Google updates `t.due` and `t.duration` rather than a block.
- A finished task keeps its past sessions as events and loses its future ones.
- Deleting a task deletes its events, tracked through the per-device `known` map, as with Todoist.
- `gcalCalendarId` is in `state.settings`, so a second device reuses the same calendar instead of making another.
  A pass waits for `sync.ready` for the same reason.

## Reading busy times

`busyOn(day)` returns `[[startMin, endMin], …]` from a cache covering the next **21 days**, refreshed every
**15 minutes** at most. It reads free/busy across the calendars in `gcalCalendars` (empty means the ones shown in
Google). The calendar list itself is cached for an hour. `schedule.js`'s `pinned()` treats busy spans as taken,
and the calendar view draws them as "Busy".

## Polling

Polling backs off while nothing changes: `POLL_STEPS` = 1 min → 3 min → 10 min → 30 min. A local save, tab focus
or any change found on either side calls `noteChange()` / `pollFast()` and resets it. A hidden tab makes no
calls. Idle costs about 4 requests an hour. **Don't reintroduce a fixed interval.**

## Disconnecting

`POST /api/gcal/disconnect` revokes the grant at Google and deletes the row. Revoking can take Gmail's grant down
with it, because Google revokes per client. Gmail then answers 404 on its token call and shows itself as
disconnected.

## Alternatives considered

| Option | Why not |
|---|---|
| The full `calendar` scope, to read events | More than needed, harder to verify, and the user asked twice for busy-only. |
| Writing blocks into the primary calendar | `calendar.app.created` can't, and a separate calendar can be hidden or deleted in one click. |
| Stable block ids | Every writer would have to keep them, and the scheduler rebuilds blocks from scratch. A set diff needs nothing from writers. |
| Google push notifications (watch channels) | They need a public HTTPS endpoint per channel and renewal every few days. Backed-off polling costs about four requests an hour. |
