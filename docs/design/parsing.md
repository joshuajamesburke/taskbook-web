# Quick add, recurrence and filters

**Modules:** `src/nlp.js`, `src/recur.js`, `src/filters.js`. All three are pure functions with no DOM, which is
why they are among the most heavily tested files (`tests/unit/quickadd`, `recur`, `filters`, `dates`), and why
the Mac app can port them and check its ports against fixtures generated from these files.

## Quick add (`nlp.js`)

One line of text becomes a whole task. `parseQuickAdd(input, {projectId})` returns
`{content, description, projectId, sectionId, labels, priority, due, deadline, duration, energy, tokens}`.
`tokens` lists the recognised spans, so the composer can highlight them as pills while the user types.

```
Draft Q3 report #Marketing /Planning @writing p1 tomorrow at 2pm for 90m every other friday {sep 30} // notes here
└── content ──┘ └project─┘ └section┘ └label─┘ └┘ └──── due ─────┘ └dur─┘ └─── recurrence ──┘ └deadline┘ └ description ┘
```

| Token | Examples | Becomes |
|---|---|---|
| `#Project` | `#Work`, `#"Two Words"`, `#Two-Words` | `projectId` (matched by `projectNamed`) |
| `/Section` | `/Planning` | `sectionId` in that project |
| `@label` | `@writing` | `labels` |
| `+energy` | `+deep`, `+light`, `+social` | `energy` |
| priority | `p1`…`p4`, `!!1` | `priority` |
| date | `today`, `tomorrow`, `fri`, `next week`, `in 3 days`, `sep 30`, `30/9`, `end of month` | `due.date`. Recurrence with no date starts today. |
| time | `at 2pm`, `14:30`, `9-11am`, `from 2pm to 4pm` | `due.time`, and a range sets `duration` too |
| duration | `for 90m`, `for 1h30`, `45min`, `2 hrs` | `duration` |
| recurrence | `every day`, `every other friday`, `every 2 weeks`, `every first monday`, `every 15th`, `every jan 5`, `every mon, wed, fri` | `due.recurring` |
| `{…}` | `{sep 30}` | `deadline` |
| ` // ` | `// notes` | `description` |

Date phrases (`parseDatePhrase`) also cover `eod` / `tonight` (today at 8 PM), `eow`, `this weekend`,
`3 weeks from now`, `next friday` (a week past the coming one), `5 jan 2027`, `2026-01-05` and `12/25` (read
day-first when the first number is over 12). A date without a year that has already passed this year means next
year. A date that doesn't exist (`feb 31`) is rejected rather than rolled over.

## Recurrence (`recur.js`)

`parseRecurrence(text)` turns "every other monday" into a rule. `nextOccurrence(due, from)` gives the next date
strictly after `from`. Completing a recurring task (`toggleTask`) moves its date forward instead of completing it.

Supported forms: every N days, weeks, months or years; every other…; day-of-week lists; "first", "second"…
"last" *weekday* of the month; a day of the month ("15th"); a yearly date ("jan 5"); and "workday" / "weekday".
A day of the month that doesn't exist in a month (the 31st in April) lands on that month's last day.

## Filters (`filters.js`)

A Todoist-style query language, compiled once into a predicate:

```
expr  := or
or    := and ('|' and)*            — ',' means '|' too
and   := unary ('&' unary)*
unary := '!' unary | '(' expr ')' | atom
```

| Atoms | |
|---|---|
| Dates | `today`, `overdue`, `tomorrow`, `no date`, `no time`, `N days`, `next N days`, `due: <phrase>`, `due before: <phrase>`, `due after: <phrase>`, `deadline: <phrase>`, `created: <phrase>` |
| Fields | `p1`…`p4`, `no priority`, `#Project`, `##Project` (with sub-projects), `@label`, `no label`, `/Section`, `no deadline` |
| Structure | `recurring`, `subtask`, `completed`, `blocked`, `blocking` |
| Size | `duration > 60`, `duration < 30`, `est > 2h` |
| Text | `search: text` |

`validateFilter()` compiles a query and runs it over a few tasks, so the filter dialog can say "matches 12" or
show the error as the user types. `FILTER_EXAMPLES` are shown as suggestions:

```
today | overdue                       Everything on your plate right now
7 days & p1                           Urgent work in the coming week
@deep & no date                       Deep work that still needs scheduling
##Work & !@waiting                    All work items not blocked on someone else
duration > 120                        Big rocks, candidates for splitting
due before: +14 days & deadline       Hard deadlines in the next two weeks
```

## Why Todoist's syntax

Many people arrive from Todoist with years of muscle memory. Matching its quick-add tokens and filter language
means there is nothing to learn. The Todoist mirror also sends recurrence as the same phrase, so Todoist parses
what Taskbook parsed.

## Alternatives considered

| Option | Why not |
|---|---|
| Ask a model to parse quick add | Quick add has to be instant and work offline, and the pills highlight as the user types, which needs a synchronous parser. |
| A parser generator for filters | There are no dependencies and no build step. A hand-written recursive-descent parser is about 150 lines. |
| RRULE (RFC 5545) as the stored form | Not readable when shown back to the user, and Todoist takes the phrase. The phrase is the stored form and the rule is derived. |
