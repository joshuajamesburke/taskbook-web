# Accounts and sync

**Modules:** `src/sync.js`, `src/google.js`, `src/ui/gate.js`, the head scripts in `app.html` and `index.html`.
**Server:** Supabase project `vzgfjwswkotvvykwiqzd`, table `public.taskbooks`.

## Goals

1. **The browser is the working copy.** The app opens, edits and saves with no network at all.
2. **One account, every device.** A second device signed in to the same account sees the same tasks.
3. **Never overwrite either side silently** when the two copies may both hold real work.
4. **An account is required**, so Assist's shared allowance, reminders by push and Google's grants have someone
   to belong to.

## The data model

One row per user:

```sql
create table public.taskbooks (
  user_id uuid primary key references auth.users,
  data jsonb not null,          -- the same blob localStorage holds, minus keys and per-device layout
  updated_at timestamptz not null default now()
);
alter table public.taskbooks enable row level security;
-- policies (set up in Supabase) limit each signed-in user to the row where user_id = auth.uid()
```

The publishable key in `sync.js` is meant to be public. Row-level security is what protects each row.

A small meta entry in `localStorage['taskbook.sync']` records which account this browser mirrors:

| Field | Meaning |
|---|---|
| `userId` | The account this browser's copy belongs to |
| `dirty` | There are local edits the cloud hasn't received |
| `cloudAt` | The `updated_at` of the cloud copy this browser last saw |

## Signing in

There are three ways in. Keep all of them.

| Path | How | When |
|---|---|---|
| **Google's button** (default) | Google Identity Services renders its button on Taskbook's own page. A hashed nonce pairs the ID token with the request, and `signInWithIdToken` turns it into a Supabase session. | Almost always. The account chooser then says "taskbook.me" instead of the Supabase host. |
| **Google redirect** | `signInWithOAuth({provider: 'google'})`. With `CALENDAR_SCOPES`, `access_type=offline` and `prompt=consent`, the returning session carries `provider_refresh_token` exactly once, and `onGoogleGrant()` passes it to `gcal.js`. | Browsers where the button can't run, and connecting Calendar at sign-in. |
| **Magic link** | `signInWithOtp({email})` | The fallback when Google sign-in isn't available. |

Supabase's redirect list must include `https://taskbook.me/app`, with the scheme. A bare hostname in **Site URL**
sends magic links to `https://<ref>.supabase.co/<hostname>`, which fails with "requested path is invalid".

### The gate

`main.js`'s `gate()` checks for a Supabase session **in `localStorage`**, which is a local check, so a
signed-in user opens the app offline. Without one, `body.gated` is set and `ui/gate.js` covers the app. Nothing
renders, no shortcut works, and nothing talks to Todoist or Google. Signing out puts the gate back and leaves the
local copy in place.

`app.html`'s head script sends a visitor with no session back to the landing page before any module loads,
unless they asked to sign in (`/app?signin`) or for a trial (`/app?try`), or a sign-in is returning. New visitors
therefore meet the landing page, never the gate cold.

## Trials: trying it before signing up

The landing page's **Get started** goes to `/app?try`, which makes a **trial**: an anonymous Supabase account
(`signInAnonymously()`), with no email, name or password. The visitor goes straight into the guided start and sees
their own week planned before anything is asked of them. Sign in still goes to the gate.

```mermaid
flowchart TD
  GS["Get started (/app?try)"] --> M{"member, own work,<br/>or a session already?"}
  M -->|yes| G[the gate, or the app]
  M -->|no| A["signInAnonymously()"]
  A -->|fails, or 8 s pass| G2["the gate, saying a trial isn't available<br/>(trial_fail)"]
  A -->|ok| T["the app, on a trial<br/>is_anonymous: true"]
  T --> S1["Save with Google:<br/>linkIdentity(ID token)"]
  T --> S2["Save with email:<br/>updateUser({email}), then the link"]
  S1 -->|linked| L["same account, now permanent<br/>sync.saved = 'linked'"]
  S2 -->|link opened| L
  S1 -->|"linking off, or the Google account<br/>already has Taskbook"| X["signInWithIdToken: another account<br/>sync.saved = 'switched'"]
  S2 -->|the address already has Taskbook| X2[an ordinary sign-in link] --> X
  L --> P[first push: the trial's work becomes the account's copy]
  X --> R["reconcile: a new account takes the work;<br/>one with work of its own asks which copy to keep"]
```

- **Who gets one.** Only a browser with no session, that has never been signed in (`taskbook.member`), and holds no
  work of its own. Anyone else most likely has an account, and a trial would start them over, so they get the gate.
  The gate itself offers "Or try it first, without an account" on the same terms, except straight after a trial
  failed to start.
- **No cloud copy.** `reconcile` and `push` do nothing for an anonymous user: a trial's work stays in the browser,
  and nothing of theirs is on Taskbook's server until they save, beyond what any account has (its Assist allowance
  count, push subscription and reminders). The session is still needed: the shared assistant and the Worker's other
  routes check it.
- **Saving keeps the same account.** Google's button links the identity to the trial's account
  (`linkIdentity({provider: 'google', token, nonce})`). Email uses `updateUser({email})`, which sends a confirmation
  link; opening it in this browser makes the account permanent. Either way the user id doesn't change, so nothing
  is copied: `onAuthStateChange` sees the same id lose `is_anonymous`, and `reconcile` pushes the first copy.
- **When it can't.** Linking needs Supabase's "Allow manual linking". If that is off, or the Google account (or the
  address) already has Taskbook, the trial signs in to that account instead, and the ordinary first-sign-in rules
  bring the work along: a new account takes it, one with work of its own asks which copy to keep. The trial account
  is then left behind.
- **Telling the two apart.** `taskbook.trial` in `localStorage` holds the trial's user id while there is one. The
  first permanent account seen after it sets `sync.saved` to `'linked'` (same id) or `'switched'`, which the visit
  counts and the "Saved" toast read, including on a page opened by the email link that never saw the trial.
- **Left trials are deleted.** `worker/trial.sql` defines `delete_stale_trials(p_days)`: anonymous accounts with no
  session used in 30 days, and every row in `public` that points at them. The Worker's cron runs it once a day.
- **Supabase settings it needs:** "Allow anonymous sign-ins" (without it, Get started falls back to the gate and
  counts `trial_fail`) and "Allow manual linking". Supabase limits anonymous sign-ins to 30 an hour per IP address by
  default; a class on one school network could reach that, and the rest would get the gate.

## Reconciling

`reconcile(user)` runs on sign-in and whenever the tab becomes visible again.

```mermaid
flowchart TD
  A[fetch my row] --> B{row exists?}
  B -- no --> P[push this browser's copy]
  B -- yes --> C{linked to this user<br/>and dirty?}
  C -- yes --> P
  C -- no --> D{linked to this user?}
  D -- no --> E{this browser has work of its own?<br/>tasks, projects, labels or filters}
  E -- yes --> F[ask: Keep this browser's / Load account copy]
  F -- keep --> P
  F -- load --> G[apply cloud copy]
  F -- closed --> SO[sign out]
  E -- no --> G
  D -- yes --> H{cloudAt changed?}
  H -- yes --> G
  H -- no --> I[nothing to do]
  G --> J[meta: linked, clean, cloudAt]
```

- A browser holding only a new account's empty Inbox takes the account's copy without asking. Offering to keep
  it would be offering to wipe the account.
- Model keys survive `applyCloud`, since the cloud copy never has them.
- `sync.ready` becomes true once the sign-in state is known and any first download has landed. Todoist, Calendar
  and the guided start all wait for it, so they never act on a copy about to be replaced.

## Pushing

`onSave(queuePush)` marks the meta dirty and debounces an upload by **1.5 s**, so a burst of edits becomes one
request. The upload is an `upsert` of the whole blob (`cloudData()`), with these stripped first:

- `apiKey` and `geminiKey`: a key typed on one device never leaves it;
- `ui`: layout is per device.

A push that fails sets the status to `error` with one toast, and leaves `dirty` set so the next `online` event or
load tries again. Hiding the tab flushes a pending push at once.

## What is not handled (yet)

**Sync is whole-blob, last writer wins, once both devices are linked.** If two devices are open on the same
account and both edit before either reloads, the second upload replaces the first device's edits in the cloud,
and the first device then loads that copy. In practice the window is small: uploads follow edits within 1.5 s,
and a device pulls on becoming visible. But it is real, and it breaks goal 3. A field-level merge is designed in
[proposals/sync-merge.md](../proposals/sync-merge.md). See also [Known gaps](../known-gaps.md).

## Alternatives considered

| Option | Why not |
|---|---|
| Server is the source of truth (fetch on every view) | It would break offline use, which is a goal, and make every interaction wait on the network. |
| A CRDT library (Automerge, Yjs) | A runtime dependency, and a large one, for a project with none. The proposal gets most of the benefit with a per-field timestamp merge. |
| Supabase Realtime subscriptions | They solve the "both open" window but not the offline case, and they keep a socket open in every tab. Worth adding with the merge, not instead of it. |
| No account at all (local only) | The shared model key needs someone to bill the allowance to, push reminders need a server-side subscription, and people expect their tasks on their phone. |
| A trial without any account (local only, until sign-up) | Assist is the point of trying it, and the shared key needs a session to count an allowance against; an allowance per browser could be reset by clearing storage. An anonymous account gives a real session with no personal data. |
| Copying a trial's work into a new account on sign-up | It works, and is the fallback, but it leaves the trial's account behind and splits its usage counts across two accounts. Linking keeps one account from first visit to last. |
| A sign-up form before the trial (email first, details later) | Still asks for something before the visitor has seen anything of their own. The trial asks nothing until they have a planned week to lose. |
| Password accounts | Passwords are something to leak and reset. Google plus magic links cover everyone, with nothing for Taskbook to store. |
