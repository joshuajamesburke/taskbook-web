# User stories

The lowest-resolution UI spec: who Taskbook is for, what they are trying to do, and what has to be true when they
are done. The screen specs ([shell](app-shell.md), [tasks](tasks.md), [Assist](assist-panel.md),
[setup](setup-and-gate.md)) and [interactions](interactions.md) give the detail.

## Who it is for

| Person | Situation | What they need from Taskbook |
|---|---|---|
| **The student** | Five courses in Canvas, assignments arriving weekly, work they don't know how to start | Assignments in one list without retyping; big ones broken into steps; a week that fits around class |
| **The overloaded professional** | Meetings all day, deep work squeezed into gaps, a to-do list that has stopped meaning anything | A plan that respects the calendar, honest warnings when it doesn't fit, and fast triage |
| **The side-project builder** | Evenings and weekends only, a goal with a date | Time-boxed sessions that add up to the deadline, and a review that says when the date won't hold |
| **The Todoist user** | Years of muscle memory, a phone app they like | The same quick-add syntax and filters, and their projects mirrored both ways |

## The first-time experience

The funnel this is designed against: **landing page → account → guided start → a planned week → coming back the
next day** because the plan has something due. `/metrics` measures each step.

1. **As a visitor**, I understand from the landing page's first screen that Assist turns whatever I hand it (a file,
   a brain dump, a big task) into tasks I can start, and I see it happen (the hero demo) before I sign up. The next
   section shows it planning my week.
2. **As a new user**, I sign in with Google in one click, with no password.
3. **As a new user**, I tell Taskbook what I use it for and when I work, in under a minute, and can skip either.
4. **As a new user**, I connect what I already use (Canvas, Gmail, Todoist) only if it fits, inline, without
   leaving setup, except for Google's consent screen, after which I come back to the same step.
5. **As a new user**, I write or say everything on my mind in one go, and Assist turns it into tasks. It asks me
   only what it genuinely can't guess, and lets me skip that.
6. **As a new user**, I see exactly what will be created, untick anything I don't want, and with one button get
   both the tasks and a planned week.
7. **As a new user who tries to skip Assist**, I'm shown what I would miss and offered one more chance, and
   skipping is still one press away.
8. **As a new user, the next day**, I open Taskbook to a Today view with my planned blocks, and a tour of the six
   things Assist can do, tried on my own tasks.

## Capturing work

- As anyone, I press `Q`, type "Call the dentist tomorrow at 10am for 15m", press Enter, and the task has a date,
  time and duration, with the parsed parts highlighted as I type.
- As a student, I paste my Canvas calendar link once, and new assignments appear in Incoming to accept or skip.
  An accepted one follows Canvas if the due date moves, and completes itself when I submit.
- As a professional, Taskbook reads my recent email and proposes the real to-dos in Incoming. It never sends, never
  changes my mail, and never adds anything without my yes.
- As anyone, I drop a PDF, an image or a screenshot on Assist and the tasks in it are proposed for approval.
- As anyone, I ramble into the mic and get separate tasks, shown to me before they are added.

## Planning

- As anyone, I type `/timeblock this week` and my tasks are placed in my working hours, around my meetings, with
  deep work in the morning and no session longer than 90 minutes.
- As anyone, I drag a block on the calendar to move it, and Google Calendar follows.
- As anyone, I type `/breakdown essay into 5 steps` and get five sized steps, in order, as sub-tasks.
- As a planner with a deadline, I see on the project header whether I'm on track, and `/review` tells me what
  will cause a miss, each with a one-click fix.
- As anyone, I start my day with `/brief`: what's due, what slipped, where to begin.

## Changing things

- As anyone, I tell Assist "move everything due Friday to Monday" and it happens. A card shows what changed, and
  Undo reverses exactly that.
- As anyone, I drag a task to where I want it and it stays there, even in Today.
- As anyone, any change I regret can be undone: the toast, `⌘Z`, or the card that made it.

## Trust

- As a user, nothing the assistant does touches my tasks without a card I can undo. Deletions, anything from a
  file or my voice, and big batches wait for my yes.
- As a user, Taskbook works offline and on a plane, and catches up when I'm back.
- As a user, my model key never leaves my device, and Taskbook never reads what's in my calendar events.
- As a user, Taskbook remembers how I work ("I focus best before noon") and I can see, edit and delete everything
  it remembers.

## Acceptance criteria that apply everywhere

- Anything typed survives a background sync landing mid-sentence.
- Every bulk change is undoable.
- Every Assist command uses the words typed after it, or says which it couldn't use.
- Every screen works at 375 px wide and in dark mode.
- Every icon-only control has an accessible name.
