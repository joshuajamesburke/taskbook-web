# State, rendering and persistence

**Modules:** `src/store.js`, `src/main.js`, `src/util.js` (`el`, `keep`), `src/ui/motion.js`, `src/ui/drag.js`
(`dragLock`)

## Goals

1. One source of truth: anything on screen can be traced back to a field of `state`.
2. No build step and no framework, so nothing between the source and the browser can go wrong or go stale.
3. Nothing the user typed or arranged is ever lost: not to a redraw, not to a background sync, and not to
   closing the tab.
4. Every destructive change can be undone.

## The state object

`state` (exported from `store.js`) is one plain mutable object:

```js
state = {
  tasks, projects, sections, labels, filters,   // the user's work
  activity,                                     // completions and other events, for streaks and Insights
  settings,                                     // DEFAULT_SETTINGS overlaid with the user's choices
  chat:     { threads, activeId },              // Assist conversations
  memory:   { notes, lastPrefAt },              // what Assist knows about how this user works
  incoming: { items, skipped, seen, skippedItems },
  ui:       { view, selectedTask, sortBy, groupBy, layout, collapsed, expanded, aiPanel, … },
}
```

### A task

| Field | Type | Notes |
|---|---|---|
| `id` | `t_…` | From `uid('t')`. |
| `content`, `description` | string | The title, and plain-text notes. A description is never HTML. |
| `projectId`, `sectionId`, `parentId` | id or null | A task with no project goes to the Inbox. `parentId` makes it a sub-task. |
| `order` | number | Position among its siblings (same project, section and parent). |
| `dayOrder` | `{date, i}` | The hand order inside a day in Today and Upcoming. It lapses when `due.date` changes. |
| `priority` | 1–4 | 1 is highest. 4 means no priority. |
| `due` | `{date, time?, recurring?}` | `date` is `YYYY-MM-DD` in local time. `recurring` is the rule text (see `recur.js`). |
| `deadline` | date or null | A hard date, separate from when the task is planned. |
| `duration` | minutes or null | The estimate. |
| `timeBlock` | `[{start, end}]` | Planned sessions in floating local time. Each writer replaces the whole array. |
| `dependsOn` | ids | Tasks that must finish first. |
| `energy` | `deep`, `light`, `social` or null | Used by the scheduler to place work at a suitable time of day. |
| `labels` | names | Label names, not ids, so a filter query reads naturally. |
| `completed`, `completedAt` | | A recurring task never sets `completed`; its date moves on instead. |
| `aiMeta` | `{generated, at, orig}` or null | Set on tasks Assist made. `orig` is what it made, so a later edit can be read as a correction. |
| `todoist`, `gcal`, `canvas`, `gmail` | link objects | Each integration's fingerprint of what it last sent or received. |
| `remind`, `actual`, `comments`, `reminders` | | Reminder override, the time it really took, comments, and legacy reminders. |

Projects, sections, labels and filters are flat arrays linked by id. The project tree is formed by
`parentId`, and the Inbox is the project with `inbox: true`.

## Mutations

All writes go through functions in `store.js`: `addTask`, `updateTask`, `deleteTask`, `toggleTask`,
`moveTask`, `setDayOrder`, `addProject`, `addSection`, `addLabel`, `addFilter`, `addNote` and the rest. Each
one changes `state` and then calls `save()` and `emit()`.

> **Rule:** never change `state` without `save(); emit()`. The UI won't redraw and the change won't be saved,
> and nothing fails loudly.

Batch callers pass `{silent: true}` and call `save(); emit()` once at the end. This happens, for example,
when Assist applies twenty actions, or when Move to today moves every overdue task.

`toggleTask` does more than flip a flag:

- **Recurring tasks** don't complete. The due date moves to the next occurrence, the completion is logged for
  streaks, and any time block is cleared.
- **Completing a parent** completes its open sub-tasks.
- **Karma** goes up by 8, 6, 4 or 3 points for priority 1 to 4, plus 2 if the task had a due date.

## Rendering

`main.js`'s `render()` is the only subscriber that draws. On every `emit()` it:

1. Returns early if a drag is in progress (`dragLock.active`), and marks a redraw as pending. Rebuilding the
   list under the pointer would drop the dragged item.
2. Captures the state of every `[data-keep]` field and `[data-scroll]` scroller (`capture()`).
3. Redraws the sidebar, the top bar and view, the details panel and the Assist panel with `clear()` and `el()`.
4. Restores the fields and scroll positions (`restore()`).

There is no virtual DOM and no diffing. Only the current view is built, never the whole workspace, so a full
redraw stays cheap. It also removes a whole class of bugs where the screen and the state disagree.

### Why `emit()` uses rAF *and* a timer

`emit()` schedules `run()` with both `requestAnimationFrame` and a 60 ms `setTimeout`. Whichever fires first
runs, and it cancels the other. A hidden tab never services rAF, so with rAF alone the pending flag would never
clear and the app would stop redrawing for good once a background sync landed in a hidden tab.

### Carrying things across a redraw

A redraw replaces every node. Two things would be lost without help:

- **What is being typed.** A field built with `keep(node, key)` stores its initial value. If it was edited,
  focused or has a selection, `restore()` puts all of that back on the new node with the same key. A `blur`
  never fires on a removed node, so without `keep` a sync landing mid-sentence would discard the sentence.
  **Any new text field in a redrawn view needs `keep`.**
- **Scroll.** An element with `data-scroll="key"` gets its `scrollTop` and `scrollLeft` back.

The inline composer goes one step further. `addRow` hands its live node to the next render, so pressing Enter
can add a task and leave the cursor ready for the next one.

### Motion across a redraw

`flip(() => { mutate(); flush(); })` in `motion.js` measures every `[data-flip]` element, runs the mutation and
a synchronous redraw (`flush()`), then animates each element from where it was to where it is now. Elements
that are new fade in and elements that are gone fade out. This is how a completed task closes up its list
instead of the list jumping. See [Interactions](../ui/interactions.md) for the timings.

## Persistence

| Step | What happens |
|---|---|
| `save()` | Runs every `onSave` hook synchronously (cloud upload, Todoist, Calendar, reminders), then debounces the write by 180 ms. |
| `writeNow()` | `localStorage.setItem('taskbook.v1', JSON.stringify(persisted()))`. |
| `pagehide` | A pending write is flushed straight away. An edit made just before the page redirected to Google's consent screen used to be lost. |
| `load()` | Reads the key and passes it to `applyPersisted`. |
| `applyPersisted(d)` | Merges `DEFAULT_SETTINGS` under the saved settings and fills in missing collections. It also runs **one-time migrations**: old `aiMode: 'api'` becomes `claude`, retired model ids map to their successors, `doubleCheck` becomes `thinkMore`, and Canvas and Gmail links move out of task descriptions. |

`persisted()` holds everything except session-only UI state. It keeps the last 400 activity entries; memory
holds up to 500.

### Caps

Assist threads share the synced blob with the tasks, so the thread list is capped at 20 threads of 80
messages. The rich output of a command (the brief, the plan review) is **rebuilt live, never stored**. Only the
sentence and the change card are saved. Memory is capped at 30 notes. When it is full, the oldest note Assist
*noticed* goes first, because what the user said outranks what was inferred.

## Undo

There are two mechanisms, and they solve different problems.

1. **The snapshot stack** (`snapshot(label)` / `undo()`). Before a destructive change the caller pushes a JSON
   copy of tasks, projects, sections, labels and filters. ⌘Z and every Undo toast pop the latest one. It holds
   60 entries and lives only for the session.
2. **A change card's own inverse.** Assist's change cards and Incoming's Accept and Skip record exactly what they
   created and what they changed (`{created, before}`). Their Undo reverses only that change. The snapshot
   stack can only unwind the most recent change, so an Undo on a card from ten minutes ago has to carry its own.

## Alternatives considered

| Option | Why not |
|---|---|
| A framework (React, Svelte, Vue) | Needs a build step or a runtime from a CDN. The project's first constraint is that source runs as written. |
| Fine-grained reactivity or DOM diffing | More code than the whole render layer, to save a few milliseconds per change. The real failure modes (lost focus, lost scroll) are handled explicitly by `keep` and `data-scroll`. |
| IndexedDB | Asynchronous, so `pagehide` couldn't flush reliably. The blob is a few hundred KB at most, well inside `localStorage`'s limit. |
| Storing the full output of commands in threads | Briefs and reviews are large and go stale the moment a task changes. Rebuilding them live keeps the sync payload small and the content current. |
| A persistent undo history | A snapshot of the whole workspace per step would grow the stored blob quickly. Change cards cover the case where undo matters most later on: a bulk change made by Assist. |
