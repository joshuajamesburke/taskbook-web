# Interactions

How interactive elements respond, across the whole app. Screen-specific behaviour is in the other UI pages.

## Keyboard

Shortcuts work only when nothing is focused that takes text, no dialog is open, and no modifier other than ⌘/Ctrl
is held. They are off behind the gate and during the guided start. `?` shows this list in the app.

| Keys | Action |
|---|---|
| **Global** | |
| `Q` | Quick add (in a project, adds there; in Today, due today) |
| `⌘K` / `Ctrl+K`, `/` | Command palette and search |
| `A` | Open Assist (in a project: its plan review) |
| `M` | Toggle the sidebar |
| `?` | Keyboard shortcuts |
| `⌘Z` / `Ctrl+Z` | Undo the last change (not while typing in a field) |
| `Esc` | Close Assist, else close the details panel, else close a menu or dialog |
| **Navigate** | |
| `G` then `T` / `I` / `U` / `N` / `P` / `S` / `C` | Today / Inbox / Upcoming / Incoming / Planner / Insights / Completed. The `G` chord waits 1.4 s for its second key. |
| `↑` `↓` / `J` `K` | Move the selection between tasks; the selected row scrolls into view |
| `Enter` | Open the selected task |
| **Selected task** | |
| `E` | Complete or reopen, then select the next task |
| `T` | Due date picker |
| `P` then `1`–`4` | Priority |
| `L` | Labels |
| `B` | Break into steps (Assist `/breakdown`) |
| `Z` | Time-block it (Assist `/timeblock`) |
| `1` | Postpone to tomorrow, with Undo |
| `Backspace` / `Delete` | Delete, with Undo |

Menus are keyboard-complete: ↑/↓ move, Enter picks, Esc closes. A picker opened from a shortcut (`T`, `L`) can
therefore be finished without the mouse. Closing a panel with the keyboard returns focus to the row that opened
it.

## Pointer

| Target | Click | Other |
|---|---|---|
| Task row | Opens details (unless the click was on a control, or text was being selected) | Right-click: task menu. Hover: actions fade in. |
| Checkbox | Completes (see below) | |
| Due date chip | Date picker | |
| `@label` chip | Opens that label's view | |
| Project chip | Opens the project | |
| Section header | Collapses or expands, gliding the content below | Enter or Space when focused |
| Sidebar resizer | | Drag, double-click to reset, ←/→ to nudge |

On touch screens (`hover: none`) nothing is hidden behind hover: the row menu button is always shown, and the
other hover actions live inside it.

## Completing a task

1. **Press:** the checkbox fills immediately.
2. **Beat:** 420 ms with the row marked as completing. A second press inside the beat cancels, and nothing
   happened.
3. **Close up:** the task completes and the list closes up with `flip()`. Rows below glide up on `--spring`
   instead of jumping.
4. A **recurring** task stays and moves to its next date. A **parent** completes its open sub-tasks with it.

## Moving a task (drag)

Taskbook does **not** use the browser's drag and drop. The user found it janky (a see-through ghost, a line, and
nothing moving until release) and asked for Todoist's feel. `ui/drag.js` is pointer-driven:

1. **Pick up:** press and travel 5 px with a mouse or pen, or rest a finger 280 ms on touch, so a swipe still
   scrolls. The task lifts out as a solid copy with the one shadow (`.lifted.up`), held exactly where it was
   grabbed.
2. **Carry:** the copy tracks the pointer 1:1. The space it left becomes a slot (`.drag-ph`, `--press` fill) that
   moves to where the task would land, and the tasks it displaces slide out of the way on `SPRING.quick`. The slot
   is placed by the carried card's middle against the others, *measured as if the slot weren't there*, which
   stops it oscillating. Within 56 px of a scroller's edge, the scroller scrolls by itself.
3. **Put down:** the copy settles into the slot on `SPRING.land` (a slight overshoot), and only then is the change
   written, inside `flip()`. The redraw therefore lands where the eye already is.
4. **Esc** glides it home. Letting go over nothing keeps the last place it was offered.

| Drop target | Result |
|---|---|
| Another place in the same list | Reorder (`moveTask` with before/after) |
| Another section or board column | Move to that section |
| An expanded parent's sub-tasks | Becomes a sub-task (never into itself or its own descendant) |
| A sidebar project, or the Inbox | Move to that project |
| A day in Today or Upcoming (list or board) | Sets the date, and **the day keeps the hand order** (`t.dayOrder`) over time and priority, until the date changes |
| A calendar slot | Schedules a time block there |

Redraws wait while a drag is in progress (`dragLock`) and run once it is put down. Past a limit, a drag
rubber-bands instead of stopping dead.

## Undo

Every destructive or bulk change can be undone, in one of three ways:

| Where | How |
|---|---|
| A toast after the change | **Undo** on toasts such as "Deleted", "Moved to tomorrow", "Moved 3 tasks to today" |
| `⌘Z` | Undoes the most recent snapshot. A toast says "Undid: *label*", or "Nothing to undo". |
| A change card in Assist, or Accept/Skip in Incoming | **Undo** on the card reverses exactly that change, however long ago |

## Toasts

- They stack at the bottom centre, 24 px up, at most three at a time; the oldest leaves when a fourth arrives.
- Each lasts 4.2 s by default, longer for ones that need reading. Hovering pauses it; leaving gives it 1.8 s.
- Each can carry one action (Undo, Review, Turn on…) and always has ✕.
- They are `role="status"`, so screen readers announce them.

## Menus and dialogs

- **Menus** grow out of the control that opened them and shrink back into it. They **close on an outside
  pointer-down**, not on click: listening for the click closed any menu whose button didn't stop propagation,
  on the very click that opened it.
- **Dialogs** (`modal`) sit centred at 12 vh from the top, up to 560 px wide (wider for Settings and shortcuts),
  over a scrim, above the Assist panel. Esc or a click on the scrim closes them. `confirmDialog` puts its
  destructive button in red. `promptDialog` focuses its field.
- Opening one while it is still leaving reverses it from where it is, because exits are transitions, not
  keyframes.

## Redraws never lose work

Every change redraws the whole UI, so:

- a field being typed in keeps its text, focus and caret (`keep`);
- scrolled panes keep their place (`data-scroll`);
- the inline composer stays live after Enter, ready for the next task.

See [State and rendering](../design/state-and-rendering.md).

## Reduced motion

With `prefers-reduced-motion: reduce`, every transition and animation takes 1 ms. Drags still track the pointer,
since that is direct manipulation, not animation. The landing page draws every demo finished.

## Accessibility notes

- Every icon-only button has an `aria-label` and a `title`.
- Rows are focusable (`tabIndex 0`); Enter and Space open them.
- Collapsible headers are `role="button"` with `aria-expanded`.
- Focus rings show for keyboard focus only (`:focus-visible`), as a 2 px accent outline.
- Dialogs are `aria-modal`, and focus returns to the opener when they close.
- Colour is never the only signal: overdue dates are also words ("Yesterday", "Mon"), and priority is also in the
  tooltip and the details panel.
