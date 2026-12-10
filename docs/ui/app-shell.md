# The app shell and its views

**Modules:** `app.html`, `src/main.js`, `src/ui/sidebar.js`, `src/ui/views.js`, `src/ui/calendar.js`,
`src/ui/planner.js`, `src/ui/stats.js`, `src/ui/incoming.js`

## Layout

```
┌────────────┬─┬──────────────────────────────────────────┬───────────────┐
│ Sidebar    │↔│ Top bar (56 px)                          │ Details panel │
│ 256 px     │ ├──────────────────────────────────────────┤ 416 px        │
│ (180–420)  │ │ View                                     │ (when a task  │
│            │ │   page column 600 px, centred            │  is open)     │
│            │ │                                          │               │
└────────────┴─┴──────────────────────────────────────────┴───────────────┘
                                         Assist panel (440 px) slides over the right edge
```

- `#app` is a CSS grid: sidebar, resizer, main, details. The Assist panel is fixed to the right edge, and the main
  area gets `padding-right` equal to its width so nothing hides under it.
- **The resizer** between sidebar and main tracks the pointer 1:1, gives way softly past 180 or 420 px
  (`rubber()`), and springs back to the limit on release. Double-click resets it to 256 px. ←/→ nudge it by 16 px
  when it has focus. The width is kept per device.
- **Collapsing the sidebar** (M, or the ☰ button) sets its column to 0.

### Below 900 px

| Part | Desktop | ≤ 900 px |
|---|---|---|
| Sidebar | A grid column | A drawer (`min(284px, 84vw)`) that slides from the left over a scrim. Tapping the scrim or a view closes it. |
| Resizer | Shown | Hidden |
| Details | A grid column | A full-height sheet from the right, `min(416px, 100vw)` |
| Assist | 440 px | Full width (`100vw`). Sheets enter from the edge they leave by. |
| Page | 600 px column | Full width, 16 px side padding; titles at 34 px |

Below 600 px, Incoming's Accept and Skip buttons drop beneath each item.

## Sidebar

From top to bottom:

1. **Header:** the mark and "Taskbook" wordmark, Search (⌘K), Settings.
2. **Add task:** a full-width primary button with a `Q` key hint. It is lime in light mode and off-white in dark.
3. **Views**, each with a count where one makes sense:

   | Row | Count | Notes |
   |---|---|---|
   | Inbox | open tasks in the Inbox | A drop target: dropping a task here moves it to the Inbox. |
   | Today | due today or earlier | The count turns red (`hot`) when anything is overdue. |
   | Upcoming | due in the next 30 days | |
   | Incoming | items waiting | Shown only once Canvas or Gmail is connected, or something is waiting. |
   | Planner | | |
   | Insights | | |
   | Completed | | |
   | Daily brief | | Opens Assist and runs `/brief`. |

4. **You're trying Taskbook**, on a trial only: the tasks are only in this browser, and Save my work (see
   [Setup, gate and tour](setup-and-gate.md#trying-it-first-and-saving)). It leaves once the trial is saved.
5. **The Assist tour card** while the tour is on (see [Setup, gate and tour](setup-and-gate.md)).
6. **Favourites:** projects, filters and labels marked favourite.
7. **Projects:** a tree, with a twisty for sub-projects, a colour dot and an open-task count. Each project row
   is a drop target for tasks. Its ⋯ menu offers Edit project, Add to (or Remove from) favourites, Review this
   plan, Break into phases, Time-block the project, Add sub-project, Add section, Archive (or Unarchive) and
   Delete project.
8. **Labels** and **Filters**, each collapsible, with their own ⋯ menus.

Choosing a view clears the selected task and, on mobile, closes the drawer.

## Top bar

Left to right:

- ☰ toggle sidebar (M);
- on board and calendar layouts only, a crumb naming the view (those layouts have no page header);
- in a project, a progress button showing `NN%` with a small bar, which opens `/review` for the project;
- in calendar layout, **Day / Week / Month**;
- in a project or Upcoming, **List / Board / Calendar**, remembered per project;
- **Sort & group** (a funnel icon), **Assist** (highlighted while the panel is open, `A`), and **View options**
  (⋯).

Sort by: Manual order (default), Priority, Due date, Date added, Name, Estimate, Smart (urgency). Group by: None /
sections (default), Priority, Due date, Project, Label, Energy.

View options: Show or hide completed, Edit project, Add section, Edit filter, Review this plan, Time-block these
tasks, Extract tasks from notes.

The top bar gains a hairline shadow once the view is scrolled more than 4 px.

## Views

Every view resolves to `{title, tasks, layout, …}` through `viewContext()` in `views.js`.

| View | Shows | Default layout | Special parts |
|---|---|---|---|
| **Today** | Open tasks due today or earlier | List | An overdue banner when anything is late: "N overdue · 3h", **Move to today**, **Triage** (Assist `/brief`). Above four overdue tasks, a sentence on why the backlog needs rescheduling. |
| **Inbox** | Open tasks in the Inbox project | List | "Everything without a home yet" |
| **Upcoming** | Open tasks; list and board show dated ones only | **Calendar** | List and board group by day, and a day keeps the hand order of what was dropped in it. |
| **Project** | Its open tasks, by section | Per project (List) | A header with a progress ring, Done, Remaining, Deadline, Projected finish and Needed per day, plus a warning when the projected finish is past the deadline. **Review plan** button. Sub-projects listed at the end. |
| **Label** `@x` | Open tasks with the label | List | |
| **Filter** | `runFilter(query)` | List | The query is shown as the subtitle. |
| **Search** | Title and description contain the text | List | Includes completed tasks. |
| **Completed** | The 200 most recently completed | List | Newest first. |
| **Planner** | Capacity over the next 14 days, what to do next and why, the unscheduled backlog | — | Workload bars from `loadProfile()`. |
| **Insights** | Streak, karma and level, a heat map, completions by day, the weekly review | — | |
| **Incoming** | Waiting proposals from Canvas and Gmail, then a folded Skipped list | — | Accept, Skip and Accept all, each undoable. |

### Layouts

- **List:** sections (or groups) with a twisty, a count and a ⋯ menu. Each section ends with an inline **Add task**
  row that adds into that section (and into today in Today, or that day in Upcoming). Collapsing a section glides
  what is below it into the space.
- **Board:** one column per section (or per day in Upcoming). Cards (`taskCard`) can be dragged between columns.
- **Calendar:** Day, Week or Month. Time blocks and timed tasks are drawn as blocks. Google busy times are drawn as
  "Busy" and can't be edited. A block can be dragged to move it or resized by its top and bottom 6 px handles. A
  task dropped on a slot is scheduled there. Undated top-level tasks are listed under the grid as **Unscheduled**,
  ready to be dropped in.

### Empty states

An empty list shows an icon, a title, a sentence and **Add a task**:

| View | Title | Sentence |
|---|---|---|
| Today | Nothing due today | A clear day. Check the Planner to pull work forward, or ask the assistant what deserves the time. |
| Filter | No tasks match this filter | Query: … |
| Completed | Nothing completed yet | |
| Anything else | Nothing here yet | Add a task, or paste your notes into the assistant and let it pull the actions out. |
