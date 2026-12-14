# The Worker

**Files:** `worker/index.js`, `worker/push.js`, `worker/push.sql`, `worker/metrics.sql`, `worker/vapid.mjs`,
`wrangler.jsonc`

The Worker is Taskbook's only server-side code. It exists for the jobs that need a secret or a server: keeping
Google refresh tokens, holding the shared model key, proxying Canvas (which has no CORS), sending Web Push when
every tab is closed, and recording usage counts. Everything else, including all task data, stays in the browser
and in Supabase under row-level security.

## Request handling

```mermaid
flowchart TD
  R[request] --> H{hostname *.workers.dev?}
  H -- yes --> X[302 to taskbook.me]
  H -- no --> A{path starts /api/?}
  A -- no --> S[static asset]
  A -- yes --> C{secrets for this group present?}
  C -- no --> N[501: not configured]
  C -- yes --> RT[route] --> AU[check Supabase JWT<br/>against /auth/v1/user] --> H2[handler]
```

- A **302, not a 301**, from `*.workers.dev`. Browsers cache a permanent redirect forever. Keeping one hostname
  means sign-ins and browser storage never split across two origins.
- **Missing secrets return 501** for that group of routes. The front end reads 501 as "no server" and falls back
  to the browser flow, so a fork deploys and works without configuring any of this.
- Callers authenticate with their Supabase access token. `userFrom()` asks Supabase's `/auth/v1/user` who it
  belongs to.

## Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/ai` | POST | The shared assistant: Gemini Flash-Lite, 25 calls per account per day (no limit for `METRICS_ADMINS`) |
| `/api/gcal/start` | POST | Returns Google's consent URL with HMAC-signed state (10-minute TTL) |
| `/api/gcal/callback` | GET | Exchanges the code for a refresh token and stores it. Also serves Gmail; the kind is in the state. |
| `/api/gcal/token` | POST | Returns a fresh short-lived access token |
| `/api/gcal/adopt` | POST | Stores a grant captured during Google sign-in, after checking it works and carries all three scopes |
| `/api/gcal/disconnect` | POST | Revokes at Google and deletes the row |
| `/api/gmail/start`, `/token`, `/disconnect` | POST | The same flow for Gmail's separate grant. Disconnect deletes the row only. |
| `/api/canvas/feed` | POST | Fetches a Canvas `.ics` feed (feed paths only, 3 MB max) |
| `/api/canvas/api` | POST | Fetches one read-only Canvas API path from an allow-list |
| `/api/push/key` | GET | The VAPID public key |
| `/api/push/subscribe`, `/unsubscribe` | POST | A device's push subscription (endpoint must be a real push service) |
| `/api/push/schedule` | POST | Replaces the account's coming week of reminders (100 max) |
| `/api/push/test` | POST | Sends a test notification |
| `/api/metrics` | POST | A batch of usage counts (closed list) |
| `/api/metrics/forget` | POST | Deletes this account's rows |
| `/api/metrics/rows` | GET | The rows, for accounts listed in `METRICS_ADMINS` |
| `/api/visit` | POST | A visitor's counts, without sign-in (closed list, bots refused) |
| cron, every minute | — | `sendDue()`: pushes reminders that have come due, then deletes them |

## The shared assistant (`/api/ai`)

1. Check the session.
2. **Bump the day's count before calling the model** (`bump_ai_usage`, atomic in Postgres). Two tabs can't both
   slip past the limit, and a call that then fails still counts. That is the conservative choice for a cost cap.
   If the count itself can't be reached, the call is let through rather than blocked.
3. Over 25 → 429 with `limit: true`. The browser falls back to the on-device engine and says so. A **trial** (an
   anonymous account, `is_anonymous` on the user) gets 15 (`TRIAL_CALLS`): enough to plan a week and try each step
   of the Assist tour, while an account anyone can make without an address can't draw the full allowance. Its 429
   says so and carries `trial: true`. Accounts in `METRICS_ADMINS` (whoever runs Taskbook) have no limit: their calls
   are still counted, and the answer carries `limit: null` and `unlimited: true`.
4. Build the request server-side:
   - the system text is `GUARD` plus the browser's system text cut to 8,000 characters, and the prompt is cut to
     60,000;
   - the model is **pinned** (`SHARED_MODEL`), so nobody can ask for an expensive one;
   - output is capped at 4,096 tokens, plus a thinking budget (2,048, or 8,192 with `think: 'high'`);
   - at most 3 attachments, PDFs and images only, 10 MB in all;
   - JSON output is requested (`responseMimeType`).
5. Return the text, the model name and the day's usage against that account's limit, so Settings can show "12 of
   25 used today".

**Trials left unsaved** are deleted once a day: the every-minute cron calls `delete_stale_trials` (defined in
`worker/trial.sql`, run by the service role only) at 04:17 UTC, for anonymous accounts with no session used in 30
days (`TRIAL_DAYS`), with every row in `public` that points at them. Without the function in the database the call
is a 404 and nothing happens.

`GUARD` keeps the shared key for planning. It is prepended on the server, so a modified browser can't remove it,
and it says "when unsure, help".

## Secrets and variables

| Name | Kind | Needed for |
|---|---|---|
| `GOOGLE_CLIENT_SECRET` | secret | `/api/gcal/*`, `/api/gmail/*` |
| `SUPABASE_SERVICE_ROLE_KEY` | secret | Everything that reads or writes the server-only tables |
| `STATE_SECRET` | secret | Signing OAuth state |
| `GEMINI_API_KEY` | secret | `/api/ai` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | secret | `/api/push/*` and the cron (`node worker/vapid.mjs` makes the pair) |
| `METRICS_SALT`, `METRICS_ADMINS` | secret | `/api/metrics*`, `/api/visit`; `METRICS_ADMINS` also lifts the limit on `/api/ai` |
| `GOOGLE_CLIENT_ID`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | var in `wrangler.jsonc` | Public values |

Secrets go in with `npx wrangler secret put NAME`, **never** in `wrangler.jsonc`.

## Server-only tables

`google_tokens`, `gmail_tokens`, `push_subs`, `reminders` and `metrics_daily` all have RLS on and **no
policies**. Only the service role can touch them, so no user can read another's grant. The SQL for the push and
metrics tables is in `worker/push.sql` and `worker/metrics.sql`, pasted into Supabase once.

## Web Push in WebCrypto (`push.js`)

Web Push needs a VAPID JWT (ES256) and an `aes128gcm` encrypted body (RFC 8291). Both are implemented with
WebCrypto alone, in 84 lines, because Workers can't load Node's `web-push`. `node worker/push.test.mjs` checks
the encryption against RFC 8291's worked example. **Run it after touching `push.js`.** A subscription whose
endpoint answers 404 or 410 is dropped.

## Alternatives considered

| Option | Why not |
|---|---|
| A traditional server (Node on a VM) | Something to patch and keep running. A Worker deploys with the static site in one command and costs nothing at this scale. |
| Supabase Edge Functions | They would split the server between two platforms. The static assets are on Cloudflare already. |
| Storing refresh tokens in the user's row | Every device's browser could read them, and the synced blob would carry a long-lived credential. |
| Counting AI calls after the call | Concurrent requests could exceed the cap. Counting first is atomic. |
