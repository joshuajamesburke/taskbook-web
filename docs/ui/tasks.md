# Tasks: row, details, quick add and pickers

**Modules:** `src/ui/task.js`, `src/ui/detail.js`, `src/ui/composer.js`, `src/ui/cmdk.js`, `src/ui/pickers.js`

## The task row (`taskRow`)

```
⠿  ◻  Draft the Q3 report                                   [Break down] 📅 ⋯
       Outline first, then numbers.
       Fri, 2 PM · 1h 30m · Due Nov 20 · ⚡ Thu 9 AM +1 · ▸ 1/3 subtasks · @writing · assist · ● Work / Drafts
```

| Part | Spec |
|---|---|
| **Grip** `⠿` | Visible on hover, at the far left. Grabbing anywhere on the row also drags (see [Interactions](interactions.md)). Hidden on touch screens. |
| **Checkbox** | 20 × 20 px, radius 6 px. Its border is tinted by priority (red P1, amber P2, blue P3, faint P4). A click completes the task (see Completing). Tooltip: "Complete (or press E) — priority N". |
| **Title** | 15 px, `--ink-1`. A finished task's title is struck through in `--ink-3`. |
| **Description** | One line, `--ink-3`, only when there is one. |
| **Metadata**, in this order, each only if present | Due date and time (a button that opens the date picker, coloured by `dateTone`, with ↻ if recurring) · estimate · **Due** + deadline (amber) · ⚡ first time block, "+N" for more sessions (accent) · sub-task count "▸ done/total subtasks" (toggles them) · "waiting on N" (blocked) or "blocks N" · the source link (Canvas or email) · `@labels` (each opens the label view) · energy chip · **assist** chip if Assist made it · comment count · ● project / section (when not already in that project) |
| **Hover actions** | **Break down** (Assist `/breakdown`), Schedule (date picker), ⋯ (the task menu). They fade in on hover. On touch screens only ⋯ shows, and stays visible. |

**States:** `.sel` (selected, `--select` background), `.done`, `.completing` (during the completion beat),
`.blocked` (dimmed metadata).

**Clicking** anywhere on the row that isn't a control opens the details panel. A drag across the text to copy it
is not a click. **Enter** or **Space** on a focused row also opens it. **Right-click** opens the task menu at the
pointer.

**Sub-tasks** appear indented under an expanded parent, with an **Add sub-task** row at the end. Dragging the
parent carries its open sub-tasks as one block.

### The task menu (⋯ or right-click)

Open · Edit title · Break into steps · Estimate & time-block · Due date · Deadline · Priority · Labels ·
Estimate · Energy · Waits on… · Move to project · Add sub-task · Duplicate · Postpone to tomorrow · **Delete**
(red). Every change takes a snapshot first, and Delete offers Undo.

## The details panel (`detail.js`)

It opens on the right (416 px; a full-height sheet below 900 px) when a task is selected. Esc closes it.

1. **Header:** the checkbox; a button naming the project path and section (● Work / Q3 / Drafts), which opens
   the project; then Assist ✦, More ⋯ and Close ✕ (Esc).
2. **Title and description:** the title is an auto-growing textarea, saved on blur or Enter. Below it, the
   description ("Add a description, acceptance criteria, links…"), saved on blur. Both are kept across redraws with
   `keep`, and each save takes a snapshot so it can be undone.
3. **Fields**, as label/value rows. Each value is a button that opens its picker:

   | Row | Shows | Empty state |
   |---|---|---|
   | From | A link to the Canvas assignment or email (only for those tasks) | — |
   | Due | Date, time, ↻ rule | Set date |
   | Reminder | Minutes before, or None (only for tasks with a time, where notifications are supported) | Turn on reminders, if they are off on this device |
   | Deadline | Date, in red | None |
   | Priority | P1–P4, in its colour | P4 |
   | Estimate | Duration | Add estimate, plus a quiet Assist button that estimates it from the wording |
   | Energy | deep, light or social | Not set |
   | Labels | `@label ✕` chips (a click removes one), plus **+ Add** | + Add |

4. **Time blocks** (only when there are some): each session as "Thu, Nov 12 · 9 AM–10:30 AM", with **Clear** to
   remove them all.
5. **Dependencies:** "Waits on" tasks, each removable, plus Add.
6. **Sub-tasks:** "done/total", a list of rows, and an Add sub-task row.
7. **Comments:** a list, then a textarea ("Add a comment… (⌘↵ to save)").
8. **The Assist menu** (✦ in the header): Break into steps, Time-block this, Review the plan around it, Make it
   concrete (rewrites a vague title as a next action, with Apply).

## Quick add (`Q`, or Add task)

A centred dialog holding the composer. It is the same composer as the inline Add task rows.

- **Live parsing.** As the user types, recognised tokens (`#project`, `/section`, `@label`, `p1`, dates, times,
  durations, recurrence, `{deadline}`) are highlighted as pills, and a preview row shows what each became. See
  [Quick add, recurrence and filters](../design/parsing.md).
- **Autocomplete** after `#`, `@` and `/`: ↑/↓ to move, Enter or Tab to pick, Esc to close the list.
- **Enter** adds the task and closes the dialog. **⌘Enter** adds and keeps the dialog open for the next one.
  **Shift+Enter** inserts a new line. **Esc** closes and returns focus to where it was.
- **Context.** Opened in a project, the task goes there. Opened in Today, it is due today.
- **Mic** (where speech is supported) dictates the line into the field, so the parser reads it.
- Inline Add task rows at the end of a section stay open after Enter, ready for the next task.

## The command palette (⌘K, or `/`)

A centred dialog with one field: "Search tasks, projects, or type a command…". Results are grouped and fuzzy
matched, at most 24:

| Group | Items |
|---|---|
| Navigate | Go to Today, Inbox, Upcoming, Incoming, Planner, Insights, Completed |
| Assistant | Daily brief, Review a plan for flaws, Break a task into steps, Auto time-block my work, Extract tasks from notes, Weekly review |
| Commands | Add task, New project, New filter, Toggle theme, Settings, Keyboard shortcuts |
| Projects, Labels, Filters | Go to each |
| Tasks | Matching titles, opening the task |

↑/↓ move, Enter runs, Esc closes and returns focus.

## Pickers (`pickers.js`)

All of them are menus anchored to the button that opened them, closed by a pointer-down outside or by Esc.

| Picker | Contents |
|---|---|
| **Date** | A field ("next tuesday, in 3 days, every monday") that accepts any date phrase or recurrence; Today, Tomorrow, This weekend, Next week (each with its day, and its icon coloured by `dateTone`); a mini calendar; a time field; Repeat…; Remove date (red, only if dated). An unparseable phrase turns the field's border red. |
| **Recurrence** | every day, every weekday, every week, every month, plus a field ("every other tuesday") |
| **Priority** | P1–P4 with their colours |
| **Labels** | Checkable list, plus a field to create a new label |
| **Project** | The tree, with sections under each project |
| **Duration** | 10m, 15m, 25m, 30m, 45m, 1h, 1h 30m, 2h, 3h, 4h |
| **Energy** | deep, light, social, none |
| **Dependency** | Search among open tasks, excluding the task itself and anything that would make a cycle |

## Completing

1. A press fills the checkbox at once (`.on`).
2. A **420 ms beat** follows, during which the row shows `.completing`. A second press inside the beat cancels.
3. The task completes, and the list closes up with `flip()`, so the rows below glide into place.
4. With `advance`, used by the `E` key, selection moves to the next task.

A recurring task doesn't disappear: its date moves to the next occurrence. Completing a parent completes its open
sub-tasks.
