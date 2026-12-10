# The planning engine (on-device)

**Modules:** `src/ai/decompose.js`, `src/ai/critique.js`, `src/ai/schedule.js`, `src/ai/coach.js`,
`src/ai/engine.js`

The on-device engine is the part of the assistant that needs no network, no key and no model. It is
deterministic: the same tasks and the same clock always give the same answer, which is why most of its tests are
plain unit tests. It does three jobs:

1. **It is the fallback.** Whenever the shared key is over its allowance, the user is signed out, or a model call
   fails, every command still answers.
2. **It is the source of truth for time-blocking.** Even with a model on, `/timeblock` is placed by
   `schedule.js`. A model can't do arithmetic over a calendar reliably.
3. **It feeds the model.** `urgency()`, `estimateMinutes()` and the structural review run before or alongside
   model calls and shape what is sent.

> **Priority note.** New assistant features are built for the model path. The on-device engine must keep working,
> but it isn't where new capability goes. See [Known gaps](../known-gaps.md).

## Breakdown (`decompose.js`)

A task is matched to one of 17 **archetypes** by regular expression on its title: write, research, build, design,
launch, plan, learn, fix, meeting, event, admin, errand, hire, migrate, test, health and finance. Each archetype
holds a template of steps with relative weights (`w`) and an energy type (`deep`, `light` or `social`). A task
that matches none of them uses `GENERIC`.

- `extractObject()` strips the leading verb ("write", "plan"…) and any trailing date phrase, so a step reads
  "Outline the Q3 report" and not "Outline write the Q3 report by Friday".
- `estimateMinutes()` sizes the whole task from its archetype and any size words. The weights then split that
  estimate across the steps, rounded to 5 minutes.
- "into N steps" in `/breakdown`'s context merges or splits the template to that count.

**Why templates and not a model?** They are instant, they work offline, and their structure (clarify, gather,
outline, draft, revise, ship) is the advice a good planner gives anyway. The model produces better *specific*
steps, which is why it takes over when available.

## Plan review (`critique.js`)

Two independent passes produce findings of the same shape:
`{id, severity: 'high'|'med'|'low', category, title, body, evidence, fix}`.

**A. Structural:** arithmetic and graph properties of the plan.

| Finding | Category |
|---|---|
| Demand exceeds the working time before the deadline; or the plan consumes almost all of it | scope |
| Tasks without estimates; a big block with no sub-steps | estimate |
| Titles that aren't a next action; tasks with no stopping condition | structure |
| Circular dependencies; a task due before what it depends on; scheduled work depending on unscheduled work; a dependency chain longer than the days left | dependency |
| Tasks finishing on or after the deadline itself; a deadline with undated tasks | risk |
| A missing kind of step (no review, no testing…); too many P1s; a blocker with no date; stale tasks; near-duplicates; work on days you don't work | structure, scope |

**B. Reasoning:** informal fallacies and cognitive biases in the prose of goals, titles and descriptions.
`FALLACIES` holds 18 patterns, each with a name, a severity and an explanation of why it matters. They include
sunk cost, false dilemma, hasty generalisation, appeal to authority, overconfidence, the "just" fallacy, an
unfalsifiable goal, scope creep markers, anchoring on a single estimate, survivorship bias and moving goalposts.
Each match carries the phrase as evidence.

Every finding carries a `fix` descriptor where one exists, for example `{kind: 'estimateAll'}`,
`{kind: 'breakCycle'}`, `{kind: 'setDue'}` or `{kind: 'merge'}` (15 kinds in all). `applyFix()` in `engine.js` turns it into
mutations inside one `snapshot`, or into a UI request for fixes that need a per-task decision
(`ui/fixmodals.js`).

`main.js` runs the structural pass once a session, 1.6 seconds after load, on projects with a future deadline.
It speaks up (a toast with **Review**) only when it finds a high-severity problem: one that will actually cause a
miss.

## Time-blocking (`schedule.js`)

`planSchedule(tasks, {from, days = 14, replan = true})` returns
`{blocks, unplaced, notes, byDay}` without touching `state`. `applyPlan(plan)` writes it.

```mermaid
flowchart TD
  A[tasks] --> B[drop completed and tasks under 5 min]
  B --> C[sort by urgency, then topological order]
  C --> D[free slots per day:<br/>working hours minus lunch,<br/>pinned blocks, timed tasks,<br/>Google busy times, the past part of today]
  D --> E{for each task}
  E --> F[sessionTarget: split evenly,<br/>none over 90 min]
  F --> G[bestSlot: strict pass, then any gap]
  G --> H[carve the session out of the gap<br/>plus breakMin buffer]
  H --> E
  E --> I[blocks, unplaced with reasons, notes]
```

### Rules, and why

| Rule | Value | Why |
|---|---|---|
| Longest session | 90 min (`MAX_SESSION`) | About the limit of useful focus without a break. |
| Shortest session | 25 min (`MIN_SESSION`) | Shorter gaps are rarely used; one pomodoro. |
| Split evenly | 100 min becomes 50 + 50, not 90 + 10 | Nobody sits down for an orphan 10 minutes. |
| Prefer a gap that fits the session whole | strict pass first | Taking whatever fitted made 30-minute scraps before lunch and a 20-minute "3 of 3" the next morning. |
| Leave no remainder under 25 min | strict pass | Same reason. Only a week too cut up for anything else relaxes it. |
| Deep-work cap | `deepWorkCapMin`, 240 min a day | Past about four hours of deep work, quality drops. |
| Energy fit | deep work early, light work late, social work mid-day | Placement scores by where in the working window a slot falls. |
| Deadlines are walls; due dates are targets | | A block past a deadline is never chosen. A due date only pulls work earlier. |
| Dependencies | a task starts after its blockers' last session | Topological order plus `placedEnd`. |
| Never in the past | today's elapsed time is not free | A block at 6 PM is no use at 8. |
| Appointments stay put | a task with a due time and no blocks is pinned | `/timeblock` leaves a task with a set time where it is. |
| Buffers | `breakMin`, 10 min, after each block | Back-to-back blocks overrun. |

Scoring in `pickSlot`: `energyFit × 26 + urgency boost − 6 × day index − wasted gap hours − (partial / 4)`. The
scan stops at the first day with a candidate scoring above 20. That keeps work early in the window without
searching all 14 days for every session.

`explainPlan()` writes the sentence shown on the change card. `loadProfile()` feeds the Planner's workload bars.

## Coaching (`coach.js`)

| Function | Used by | What it does |
|---|---|---|
| `dailyPlan(day)` | `/brief` | What's due, what slipped, the first thing to start (highest `urgency()` that isn't blocked), and whether the day is over capacity. It writes its own headings from the day, so `/brief friday` reads naturally. |
| `weeklyReview(weeksAgo)` | `/week` | Completions, slips, streak and karma for a week. |
| `extractTasks(text)` | `/extract` | Splits notes into lines and keeps those with a verb of commitment (`ACTION`) that aren't chatter (`NOT_AN_ACTION`). "Sam will send the deck" becomes "Send the deck (Sam)" labelled `@waiting`, and "Dana needs the slides" becomes "Send Dana the slides". "urgent" or "asap" makes it P1. Each line then goes through `parseQuickAdd` for dates and estimates. |
| `nextUp()`, `projectHealth()` | the Planner, project headers | What to do next, and a project's progress, projected finish and minutes needed per day. |
| `inferDuration`, `rewriteVague`, `boundScope` | review fixes | The fixes behind "no estimate", "not a next action" and "no stopping condition". |

## Alternatives considered

| Option | Why not |
|---|---|
| Let the model place time blocks | Models are unreliable at interval arithmetic and at respecting dozens of constraints. A wrong block on a real calendar costs trust, and the deterministic scheduler is fast and testable. |
| A constraint solver (ILP) | Exact, but it needs a library (there are no dependencies) and its results are hard to explain. A greedy scheduler with a good order gives plans a person can follow, and `explainPlan` can say why. |
| Drop the on-device engine now that the shared key exists | Offline use, signed-out use and over-allowance use all need it, and it is the fallback for every failure. |
