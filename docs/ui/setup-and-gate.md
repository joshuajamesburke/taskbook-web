# The gate, the guided start, the tour and Settings

**Modules:** `src/ui/gate.js`, `src/ui/onboard.js`, `src/ui/tour.js`, `src/ui/settings.js`, `src/ui/nudge.js`,
`src/ui/nps.js`. Behind them: [Onboarding](../design/onboarding.md), [Accounts and sync](../design/sync-and-accounts.md).

## The gate (sign-in)

A full-screen card on the paper ground, above everything else (z-index 75). Nothing of the app renders behind it.

```
             ▣ Taskbook

        Sign in to Taskbook
   Your tasks are kept in your account, so they're there on
   every device. New here? Signing in creates one.
   Or try it first, without an account               link to /app?try; hidden for a browser that
                                                     has been signed in, and just after a trial failed
   [ G  Continue with Google        ]      Google's own button (filled black in dark mode)
   ☐ Also connect my Google Calendar

   ─────────────── or ───────────────
   [ you@example.com                ]
   [ Email me a link ]

                Privacy
```

There are no passwords. A status line under the form changes with the state:

| State | Status line |
|---|---|
| Default | Empty |
| A link was sent | "Link sent to *address*. Open it in this browser to finish signing in." |
| Sending failed | "Couldn't send the link: *reason*" (in red) |
| Arriving from a link or Google | "Signing you in…". After 8 seconds without a session, the form becomes usable again. |
| A link failed (expired or reused) | Supabase's error plus "Send yourself a new link below." (in red) |
| A trial couldn't start | "Trying Taskbook without an account isn't available just now. Sign in to start; it takes a moment." |

Enter in the email field sends the link. While the gate is up, `body.gated` is set and no global shortcut works.

## Trying it first, and saving

**Get started** doesn't show the gate: it opens the app on a trial (an account with no details), on a blank
paper screen for the moment the account takes, then the guided start. Three places offer to save it, all built by
`saveBlock()` in `ui/save.js`, so they look and behave the same:

```
   Keep this week                                       on the guided start's last step, under the plan
   You're trying Taskbook without an account, so this plan is only in this browser.
   Save it to an account to keep it and open it on your other devices.
   [ G  Continue with Google        ]
   ─────────────── or ───────────────
   [ you@example.com            ] ( Email me a link )   outlined: Open Taskbook below is the lime button
```

| Where | What |
|---|---|
| The guided start's **Your week, planned** | The block above, once. Open Taskbook goes on without saving. |
| The sidebar, above the tour card | **You're trying Taskbook**: "Your tasks are only in this browser until you save them to an account." and an outlined **Save my work**, which opens the block as a dialog (title "Save your work", with what saving gives and Not now). |
| Settings → Sync | The block, with "End the trial" (asks first; back to the gate, the tasks stay in this browser). |

| After | Status line or toast |
|---|---|
| Email link sent | "Link sent to *address*. Open it in this browser to save. Everything stays here in the meantime." |
| That address already has Taskbook | "*address* already has a Taskbook account, so we sent a sign-in link. Open it in this browser, then choose which copy to keep." |
| Saved (Google, or the link opened) | Toast: "Saved. Your work is in your account now." The card leaves the sidebar. |
| Signed in to an account that already existed | Toast: "Signed in to your account." (and, if it has work, the usual choice of which copy to keep) |
| Google's button can't load | A grey line in its place: "Google's button can't load here. Use an email link instead." |

## The guided start

It uses the gate's full-screen page style, with one card per step, a step indicator, **Back**, and **Skip setup**
in the corner. Every step can be skipped.

| Step | Controls | Validation and defaults |
|---|---|---|
| **1. What's Taskbook for?** | Multi-select cards: School (classes, assignments, exams), Work (projects, deadlines, meetings), A side project, Life admin (errands, bills, home, health) | Optional. Under it: "Assist will remember: …" |
| **2. Your hours** | Presets suggested from step 1: After class (weekdays 3:30–9 PM), In the school day (8 AM–3 PM), Office hours (9 AM–5:30 PM), Early starts (7 AM–3 PM), Evenings (6–10 PM), Weekends (Sat–Sun 10 AM–5 PM); or custom | Capacity is set to ¾ of the window. Nothing picked in step 1 suggests the Work and side-project presets. Previews the memory note. |
| **3. Connect what you use** | Only those that fit step 1. Canvas (feed link or school + token) and Todoist (token) inline; Gmail through Google | All optional. Leaving for Google's consent screen comes back to this step. |
| **4. Brain dump** | A large textarea whose example lines match step 1 (by default "Finish the report by Thursday / Call the dentist / Groceries on Saturday / Plan the trip in June"), and a mic | The lime button is **Plan it with Assist**. Empty plus Skip this → the skip confirmation. |
| **5. Assist plans it** | Thinking → questions (all shown at once, each skippable, a file question with a drop zone) → the proposal grouped by project, each line ticked → **Add N and plan my week** → the week, drawn as blocks | Deletions are unticked by default. Without a model, the same list comes from the quick-add parser. |

**The skip confirmation** replaces the card's content with what Assist would have done. **Plan my week with
Assist** has focus and goes to the brain dump; **Skip anyway** is the second button. Esc on this screen keeps it
open.

**Finishing** opens Upcoming with the planning thread in Assist, then starts the tour.

## The Assist tour card

A card in the sidebar under the views:

```
┌ Get to know Assist ───────────────────── ⋯ ┐
│ ✓ Change things in your own words           │
│ ✓ Break a big task into steps               │
│ ○ Plan your week                  Try it →  │
│ ○ Find the holes in your plan               │
│ ○ Start the day with a brief                │
│ ○ Teach it how you work                     │
└─────────────────────────────────────────────┘
```

**Try it** opens Assist with the step already written in the composer and a card above it explaining why ("It
fits your tasks into your working hours, around what is already on your calendar."). Pressing Enter runs it. A
step ticks only after it has run. ⋯ → Hide the tour hides the card. Settings → General → Assist tour shows it again.

## Settings

A wide dialog with a tab row: **General · Working hours · Reminders · Assistant · Sync · Todoist · Calendar ·
Canvas · Email · Data**. Changes save as they are made; there is no Save button.

| Tab | Contains |
|---|---|
| General | Theme (Light / Dark / System), Week starts on (Sunday / Monday), Daily goal, Weekly goal, Show completed tasks in lists, Usage counts (on/off, with what is counted), Guided start (Run it again), Assist tour (Show again) |
| Working hours | Working days, Start and end, Lunch starts, Lunch length, Realistic capacity per day, Deep-work ceiling per day, Break between blocks |
| Reminders | On this device (on/off, with an iPhone note where relevant), Remind me (Never, at the start, or 5, 10, 15 or 30 minutes, 1 or 2 hours, or a day before), Time blocks, Morning summary (time or off), a test notification, Install (where offered) |
| Assistant | Engine (Taskbook / Claude / Gemini / On-device), the key and model for Claude or Gemini, Connection (test it, and today's usage of the shared allowance), Automatic review, **Think harder**, Memory (the notes, each editable and removable, by source), Learning, Time check-ins |
| Sync | Signed in as …, Sign out; or Google / Email instead when signed out; on a trial, Save your work and End the trial |
| Todoist | API token, Connected as …, Projects to send |
| Calendar | Google Calendar connect or disconnect, Writing to the "Taskbook" calendar, Meetings (plan around busy time), Calendars to read, Timed tasks; OAuth client ID only for forks |
| Canvas | Calendar feed link, or Canvas address plus Access token, and Check now |
| Email | Gmail connect or disconnect, Reading new email in your primary inbox, Check now |
| Data | Export (JSON), Import, Reset (asks first) |

Model keys are labelled as staying on this device. They are blanked before every upload (see
[Accounts and sync](../design/sync-and-accounts.md)).

## Small prompts that arrive on their own

| Prompt | Where | When | Spec |
|---|---|---|---|
| Time check-in (`nudge.js`) | With the toasts | After an estimated one-off task is finished, at most twice a day and three hours apart. Three ignored in a row pause it for a week. | "How long did *X* really take?" with durations to tap, not a field |
| Recommend question (`nps.js`) | A small card | Third day of use, once per account, at most three showings | 0–10 buttons and a dismiss |
| Reminders offer | A toast | The first reminder this device could have shown, never during setup | **Turn on** |
| Metrics notice | A toast | Once, after the first batch of counts lands | Says that feature use is counted (never what tasks say) and where to turn it off |
| Auto review | A toast | Once a session, 1.6 s after load, only for a high-severity finding on a project with a future deadline | "*Project*: N problems that will cause a miss" with **Review** |
