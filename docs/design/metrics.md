# Usage metrics, visitors and the dashboard

**Modules:** `src/metrics.js`, `src/visit.js`, `src/landing/track.js`, `src/ui/nps.js`, `rateRow` in
`src/ui/aipanel.js`, `src/dashboard/` (`report.js`, `main.js`), `metrics.html`.
**Server:** `/api/metrics*`, `/api/visit`, table `public.metrics_daily` (`worker/metrics.sql`).

## Goal

Decide what to improve on evidence, without collecting anything a user would mind. **Numbers only, ever.** No
titles, names, prompts, email addresses, IP addresses, per-event timestamps or error text. An error message can
quote a task, so error text is out too.

## Counting in the app

`count('ask')` adds to an in-memory counter. `startMetrics(snapshot)` sends a batch 3 seconds after opening (so
someone who looks and leaves is still counted), then every minute, with a snapshot of general facts from
`usageSnapshot()` in `main.js`:

| Snapshot fact | Values |
|---|---|
| `engine` | `shared`, `claude`, `gemini`, `device` |
| `device`, `browser` | `phone`, `tablet` or `computer`; `chrome`, `safari`, `firefox`, `edge` or `other` |
| `theme` | `light`, `dark`, `system` |
| `tasks`, `projects` | size buckets: `0`, `1-9`, `10-49`, `50-199`, `200+` |
| `gcal`, `todoist`, `canvas`, `gmail`, `remind`, `installed` | yes or no: whether each is connected, never what came from it |
| `done_7`, `ai_made_30`, `ai_done_30`, `ai_fixed_30`, `notes` | counts, capped at 5,000 |

The Assist figures are the honest test of it: do people finish what it makes, or rewrite it?

### The server keeps a closed list

`worker/index.js` holds `METRIC_COUNTS` (counter names) and `METRIC_SNAPSHOT` (snapshot fields with their allowed
values). **Anything not on the list is dropped.** A new counter therefore means adding it to the Worker, and the
privacy page changes whenever the *kind* of thing counted changes.

### Storage

```sql
create table public.metrics_daily (
  pid text not null,        -- HMAC(METRICS_SALT, user id), or 'v.' + HMAC of a visitor id
  day date not null,        -- UTC
  counts jsonb not null,    -- added to atomically by bump_metrics
  snapshot jsonb not null,  -- the latest values
  primary key (pid, day)
);  -- RLS on, no policies; rows expire after 400 days
```

There is one row per account per UTC day. The id is a salted hash, so the table can't be joined back to an
account without the salt.

### Who is counted

- `settings.metrics` is the switch (Settings → General). Turning it off also deletes that account's rows
  (`/api/metrics/forget`). Each account is told once, after its first batch lands (`metricsSeen`).
- Accounts in `METRICS_ADMINS` aren't counted (nor limited on the shared assistant). With few users, the owner's own testing would swamp everyone
  else's.
- Without `METRICS_SALT`, every route answers 501 and the browser goes quiet for the session. A fork records
  nothing.

## Visitors (before sign-up)

`src/visit.js` imports nothing store-backed, so the landing page can load it.

- A browser that hasn't signed up gets a random id in `localStorage['taskbook.visit']`, with its first-visit
  day, a `source` bucket and any `?ref=` tag.
- Its counts go to `POST /api/visit` (no sign-in; its own closed list, counts capped at 50; other sites' origins
  and bot user agents are refused) under `v.` + an HMAC of the id.
- `landing/track.js` counts the view, sections reached, 15 seconds on the page, the hero demo finishing, and which
  button was pressed. The gate counts itself.
- The first signed-in open (`noteSignedIn`) counts `signup` against the visit (`new` if the account is under 30
  minutes old) and sets `taskbook.member`, after which that browser's visits aren't counted.
- **A trial is still a visitor** (Get started makes an anonymous account, see
  [Accounts and sync](sync-and-accounts.md#trials-trying-it-before-signing-up)). Starting one counts `trial_start`
  once (`trial_fail` if it couldn't), Assist planning a week in it `trial_planned`, the save being offered
  `save_shown`, and the way chosen `save_google` or `save_email`. Saving it is the sign-up: `signup` plus
  `trial_saved`, even though its account is older than the half hour, because linking keeps the account the trial
  began with. A trial that ends by signing in to an account that already existed is `signin_returning`, not a
  sign-up. The account snapshot carries `trial` (true until saved), so the dashboard can say how many of its
  accounts are still trials.
- **The visitor id is never sent with an account.** The dashboard's funnel past "Created an account" comes from
  the accounts made in the same range, and must stay that way.
- Global Privacy Control, Do Not Track and the privacy page's "Stop counting this browser"
  (`taskbook.nocount`) all switch visit counting off. Country comes from Cloudflare's `request.cf.country`. The
  IP is never stored.

## Asking, as numbers

- **The recommend question** (`ui/nps.js`): "How likely are you to recommend Taskbook?", 0 to 10 (`nps_N`),
  asked once per account on its third day of use. Never during the guided start or with counting off. An answer
  or a dismissal ends it for good; if ignored, it shows three times at most.
- **"Useful?"** (`rateRow`): under the latest Assist answer only, counted per kind (`fb_up_ask`,
  `fb_down_timeblock`…). A thumbs-down then offers four fixed reasons (`fb_why_*`).
- **No free-text box**, because text is what can't be kept.

## The dashboard (`/metrics`)

`metrics.html` with `src/dashboard/` is a standalone page for `METRICS_ADMINS`. It fetches rows
(`GET /api/metrics/rows`, 1,000 per page) and adds them up **in the browser** (`report.js`, pure functions, so a
Worker's CPU limit never matters). It is organised by the decision each number informs: From visit to user; Do people
come back?; Do new accounts get to the good part?; Is Assist earning its place?; Would they recommend it?; What
should be built, or cut?; Is anything broken?; Who is using it? Like the landing page, it must never import a
store-backed module.

**Measuring the trial.** "From visit to user" has the trial's own funnel (of the visitors who started one: planned a
week in it, were offered a save, saved it) and a table **by the week they first visited**: visitors, Get started
presses (not Sign in), trials and sign-ups, with the rate. The weeks before the change and after it are rows of the
same table, which is the before and after; with few visitors, read the counts rather than the rates. The funnel's
step after pressing a button is "Started a trial or reached sign-in", since Get started no longer shows the gate.

## Alternatives considered

| Option | Why not |
|---|---|
| A third-party analytics script | It would send every visitor's IP and page to another company, and need a cookie banner. |
| Event logs with timestamps | Timestamps plus a hashed id can be used to re-identify someone. Daily counts answer the same questions. |
| Free-text feedback | Text can contain anything, including the user's tasks. Fixed reasons give a usable signal and keep the numbers-only rule. |
| Linking visitor ids to accounts for an exact funnel | It would join pre-sign-up browsing to an identity. The range-based funnel is close enough. |
