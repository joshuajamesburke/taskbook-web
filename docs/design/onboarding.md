# The guided start and the Assist tour

**Modules:** `src/ui/onboard.js`, `src/ui/tour.js`, `src/ui/gate.js`

## Why it exists

A new account starts with an empty Inbox. An empty task manager shows nothing of what makes Taskbook different.
The first session therefore has to end with **a real week, planned by Assist, from the user's own words**, before
the user has had a chance to leave.

The flow was shaped by the first-time-experience funnel that `/metrics` measures: landing page → account → setup
→ a planned week → back the next day because the plan has something due.

## The guided start (`onboard.js`)

It runs on a full-screen page like the gate, once the account's copy has landed (`sync.ready`), for an account
with no tasks. It runs only once: `settings.onboarded` syncs, so a second device doesn't repeat it. Settings →
General → Run it again, or `taskbook.onboard()` in the console, brings it back.

```mermaid
flowchart LR
  S1["Step 1: what it's for<br/>school, work, side project,<br/>life admin, any mix"] --> S2["Step 2: hours<br/>presets from step 1"]
  S2 --> S3["Step 3: connections that fit<br/>Canvas, Gmail, Todoist"]
  S3 --> S4["Step 4: brain dump<br/>typed or spoken"]
  S4 --> S5["Step 5: Assist plans it<br/>questions → proposal → week"]
  S5 --> U[Upcoming, with the<br/>thread open in Assist]
```

| Step | What happens | Why |
|---|---|---|
| 1. What it's for | Pick any of school, work, a side project, life admin | Chooses the presets in step 2 and the connections in step 3, and becomes a memory note. |
| 2. Hours | Presets suggested from step 1. Written to the working hours, with a daily capacity of three quarters of the window. | The scheduler needs hours, and nobody plans every minute. |
| 3. Connections | Only those that fit: Canvas and Gmail for school, Gmail and Todoist for work… Canvas and Todoist connect inline. | Work that already exists elsewhere makes the first plan real. |
| 4. Brain dump | A big text box, or the mic. The button is the lime **Plan it with Assist**. | Getting everything out of their head is the job; structure comes next. |
| 5. Assist plans it | Inside setup, not after it closes. See below. | The value has to arrive before the user leaves. |

**Step 5 in detail:**

1. `askAssistant` reads the dump (as speech, if it was dictated).
2. It may ask its questions. In setup they are shown all at once with Skip, and a file question takes a document
   attached or dropped. The answers go back as a turn that can't ask again.
3. What it proposes is listed for a yes, grouped by project, with deletions unticked, so `needsApproval` is always
   met.
4. **Add N and plan my week** applies it, then runs `planSchedule` on the new tasks that have no time of their own,
   and shows the week.
5. With no model, or a failed call, each line goes through `parseQuickAdd` instead and is still planned.

**On a trial** (Get started makes one: an account with no details, see
[Accounts and sync](sync-and-accounts.md#trials-trying-it-before-signing-up)), the planned week is where saving is
offered: a **Keep this week** block under the plan, with Google's button and an email row (`ui/save.js`). It is the
moment the visitor has the most to lose and has already seen what Taskbook does. Open Taskbook goes on without it;
after that the offer is only a card in the sidebar and Settings → Sync, and nothing pops up again. Counted as the
visit counts `trial_planned` and `save_shown`.

The exchange is saved as an Assist thread: the questions, an applied action card and a time-block change card,
both undoable. Finishing opens Upcoming with that thread in the panel. Without a plan it finishes on Incoming if
something is waiting there, otherwise on Today.

**Memory first.** The answers to steps 1 and 2 become memory notes (source `asked`, flagged `onboard`, so a re-run
replaces them). Each step previews them as "Assist will remember". They are saved **before** the plan call, so
that prompt, and every later one, knows who the user is.

**Surviving Google's consent screen.** Connecting Gmail leaves the page, so progress is kept in
`sessionStorage['taskbook.onboard']` and the flow resumes at the same step. Assist's answer isn't kept there, so
a reload on step 5 asks again. The exception is when the plan was already made (`p.planned`): asking again would
make every task twice.

While it is up, the global shortcuts are off (`body.onboarding`), files dropped outside the card are refused, and
the reminders offer waits.

### Skipping Assist asks first

The user asked for this to be harder. Skip setup, Esc, or Skip this on an empty brain dump, before anything is
planned, shows a step in the card saying what Assist would do. **Plan my week with Assist** (straight to the brain
dump) has focus, and **Skip anyway** is a second press. Mid-plan, the step says what is waiting instead. Esc
there stays put. The outcomes are counted as `ob_skip_asked` and `ob_skip_back`.

## The Assist tour (`tour.js`)

The tour covers what the guided start doesn't show, tried on the user's own tasks. A card in the sidebar
(`settings.tour = {done, hidden}`, synced) lists six steps until all are done or it is hidden:

| Step | Primed text | Ticked when |
|---|---|---|
| Change things in your own words | "Move *their nearest dated task* to *the day after*" | an Ask turn runs |
| `/breakdown` | their biggest task that isn't already in steps | the command runs |
| `/timeblock` | | the command runs (a planned week in setup ticks it) |
| `/review` | | the command runs |
| `/brief` | | the command runs |
| "remember…" | "Remember that I …", to finish | a `told` memory note exists |

**Try it** opens Assist with the step already typed and waiting for Enter (`state.ui.aiPanel.prime`, filled by
`primeFor`), with a card above the composer saying why. A step is ticked only when it has actually run (`tried()`
in `aipanel.js`), and the card then offers the next one. Finishing the guided start starts the tour and opens
Assist on its first step, except after Skip anyway. Settings → General and `taskbook.tour()` bring it back.

## Alternatives considered

| Option | Why not |
|---|---|
| An empty app with tooltips | Tooltips explain features; they don't show value. A planned week does. |
| Seeding demo tasks into new accounts | Someone else's tasks have to be deleted before the app is useful. `taskbook.demo()` is still there for showing it off. |
| Planning after setup closes | Once setup closes, Assist is one more thing to discover. Planning inside setup delivers the value before the user can leave. |
| A one-click Skip | Skipping Assist skips the reason to use Taskbook. The second press costs a second and says what they would miss. |
