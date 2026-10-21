# Taskbook

A task manager with Todoist's feature set underneath and a planning assistant on top.

The assistant does three things a normal to-do app can't: it **breaks work into
startable pieces**, it **fits that work into your actual calendar**, and it
**argues with your plan** — checking the arithmetic, the dependency graph and
the reasoning in how the plan is written.

It runs entirely in the browser. No build step and no backend of its own beyond a small Worker; you sign in (Google or an emailed link) and a copy is kept in Supabase, while the browser stays the working copy.

```bash
node serve.mjs
```

Then open <http://localhost:4173/app> for the app (<http://localhost:4173> is the landing page). Data lives
in `localStorage`; a new account starts with an empty Inbox. To try everything on sample data, run
`taskbook.demo()` in the browser console (it replaces the tasks in that browser), and `taskbook.clear()` to empty
it again. Both keep your settings and Assist's memory, and ⌘Z undoes either.

---

## The task manager

Everything you'd expect from Todoist, and a few things it doesn't have.

**Tasks** — priorities P1–P4, labels, projects, sections, unlimited sub-task
nesting, descriptions, comments, recurring schedules, due dates *and* separate
hard deadlines, drag-and-drop reordering, completion history.

**Natural-language quick add.** One line sets everything:

```
Draft the launch retro doc #Atlas-Launch @deep p1 next tuesday at 2pm for 90m {sep 19} // include the rollback timeline
```

| Syntax | Sets |
|---|---|
| `#Project` `#"Two Words"` | project (created if new) |
| `/Section` | section |
| `@label` | label (created if new) |
| `p1`–`p4`, `!!1` | priority |
| `tomorrow`, `next tuesday`, `in 3 days`, `sep 19`, `12/25`, `eow` | due date |
| `at 2pm`, `14:00`, `9–11am` | time (a range also sets the estimate) |
| `for 90m`, `2h30` | estimate |
| `every other monday`, `every weekday`, `every last friday` | recurrence |
| `{sep 19}` | hard deadline |
| `+deep` `+light` `+social` | energy type |
| `// text` | description |

**Recurrence** handles `every day`, `every N days`, `every weekday`, `every
other tuesday`, `every mon, wed, fri`, `every 15th`, `every first monday`,
`every last friday`, `every jan 5`, with month-end clamping (`every 31st` →
Sep 30, Oct 31).

**Filters** are a real query language, not a keyword match:

```
(p1 | p2) & 7 days & !@waiting
##Work & no date & duration > 120
due before: +14 days & deadline
blocked | blocking
```

`&` `|` `!` `( )` compose; atoms include `today`, `overdue`, `N days`,
`p1`–`p4`, `#Project`, `##Project` (with sub-projects), `@label`, `/Section`,
`no date`, `no label`, `no estimate`, `recurring`, `subtask`, `blocked`,
`blocking`, `search: text`, `due before: friday`, `deadline: +7 days`,
`duration > 120`.

**Views** — Today, Upcoming (day/week/month calendar), per-project list, board
and calendar, Planner, Insights, Completed. Sort by priority, due date, name,
estimate or smart urgency; group by priority, due date, project, label or energy.

**Beyond Todoist** — task **dependencies** with cycle detection, **time
estimates** and **energy types** that drive scheduling, **hard deadlines**
distinct from due dates, a **capacity model** (your real working hours, not the
length of your day), and a **workload view** that shows the next two weeks
against the hours you actually have.

**Keyboard** — `Q` quick add · `⌘K` palette · `A` assistant · `G`+`T/I/U/P/S/C`
navigate · `E` complete · `T` date · `P`+`1–4` priority · `L` labels · `B` break
down · `Z` time-block · `⌘Z` undo · `?` full list.

---

## The assistant

Six tabs, all reachable from the ✦ button or `A`.

### Break down
Classifies the task — writing, research, build, design, launch, planning,
learning, debugging, meeting, event, admin, errand, hiring, migration,
verification, habit, finance — and expands it against a template for that kind
of work, sized to a total estimate and split so each step fits one sitting.

Steps are editable before you accept them, granularity is adjustable, and
"chain them in order" wires the sub-tasks into a dependency chain. Projects get
the same treatment as gated phases.

The ordering carries opinions. A build starts with a thin end-to-end slice
because that retires integration risk early. Writing drafts the introduction
last. Research states its stopping condition first, since open-ended research is
the most common way this kind of task overruns.

### Review plan — the flaw finder
Two independent passes.

**Structural** — arithmetic and graph properties:

- total estimated work vs. real capacity before the deadline (the planning fallacy, measured)
- days over capacity, and by how much
- tasks over ~3h with no sub-steps
- the critical path vs. the time remaining — the part no amount of parallel effort shortens
- circular dependencies
- dependencies due *after* the task that needs them
- commitments resting on blockers that have no date at all
- a task blocking three or more others while carrying no date itself
- no buffer between the last piece of work and the deadline
- missing phases for the kind of project: verification, rollback, rehearsal, communication, a definition of done
- tasks that aren't next actions, work with no stopping condition, missing estimates, priority inflation, stale items, near-duplicates, work landing on non-working days

**Reasoning** — informal fallacies and cognitive biases in how the plan is
*written*, over project goals, task titles, descriptions and comments:

sunk cost · false dilemma · hasty generalisation · appeal to authority ·
post hoc / false cause · bandwagon · circular reasoning · slippery slope ·
overconfidence and absolutes · the "just" fallacy · unfalsifiable goals ·
scope-creep markers · anchoring on a single estimate · survivorship bias ·
assumption stated as fact · appeal to novelty · correlation treated as
causation · moving goalposts

Each finding quotes the phrase that triggered it, explains why it matters, and
where possible offers a one-click fix: fill in estimates, rebalance overloaded
days, schedule the blockers, pull work forward, break the cycle, demote priority
inflation, add the missing step, or open a triage sheet that shows what to cut
to make the plan fit.

The health score is saturating rather than linear — the tenth problem shouldn't
cost what the first did, or every messy plan collapses to the same number.

### Time-block
Packs work into real calendar slots: working hours and days, lunch, breaks
between blocks, dependency order, hard deadlines as walls and due dates as
targets, a daily deep-work ceiling, and energy matching — concentration work
lands in the morning where it's cheapest, admin fills the afternoon. Long tasks
split into evenly sized sessions rather than one unbroken block. It tells you
what it did and why, and what it couldn't place.

### Brief
The day's load against your capacity, what's overdue, what's due but blocked,
the three-to-five things worth committing to, and which of them need the morning.

### Extract
Paste meeting notes or a brain-dump. Only actual commitments come back —
decisions, status updates and headers are dropped. Dates, urgency and owners are
read from the wording; "Dana needs the Q3 numbers by Friday" becomes "Send Dana
the Q3 numbers", due Friday.

### Week
What the week produced, what slipped, intake vs. completion rate, your strongest
day, and the tasks that have quietly been open for a month.

---

## On-device vs. Claude

Everything above runs **locally by default** — deterministic, offline, instant.
The archetype library, the fallacy patterns, the capacity arithmetic and the
scheduler are all ordinary code.

Adding a Claude API key (Settings → Assistant) swaps the model in for the parts
where judgement helps: breakdowns of unusual work, plan flaws a rule can't
express, and note extraction. The local engine stays as the fallback if a call
fails. The key is stored in this browser only and sent directly to
`api.anthropic.com` — a key in a browser is visible to anything running on the
page, so use one you can revoke.

---

## Layout

```
index.html           the landing page (src/landing/, styles/landing.css, landing/ images)
app.html             the app, served at /app
privacy.html         the privacy page, served at /privacy
serve.mjs            static file server for local preview
styles/app.css       design system: tokens, dark/light, layout
src/
  util.js            DOM helpers, date maths, icon set
  store.js           state, persistence, undo, dependency graph
  nlp.js             quick-add parser
  recur.js           recurrence rules
  filters.js         filter query language (lexer + recursive-descent parser)
  seed.js            a new account's empty Inbox, and the demo workspace
  ai/
    decompose.js     archetype detection + step templates
    critique.js      structural pass + reasoning pass
    schedule.js      time-block planner
    coach.js         next-up ranking, daily brief, weekly review, extraction
    engine.js        orchestration + one-click fix application
    llm.js           optional Claude API adapter
  ui/                shell, sidebar, views, board, calendar, planner, stats,
                     task rows, detail panel, composer, pickers, command
                     palette, assistant panel, settings, shortcuts
```

The demo workspace (`taskbook.demo()`) has a deliberately flawed launch project — over
capacity, big unsplit tasks, a missing rollback plan, and a goal written with a
sunk-cost appeal, a false dilemma and a "we just need to". The review finds all
of it.
