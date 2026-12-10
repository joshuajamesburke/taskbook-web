# Taskbook documentation

Start with the [README](../README.md) for what Taskbook is and how to run it, then [Architecture](architecture.md)
for how the pieces fit. Everything else is grouped below by what you are trying to do.

## How it's built: design docs, one per subsystem

Each explains how the subsystem works, why it is designed that way, and what was considered and rejected.

| Subsystem | Doc | Main modules |
|---|---|---|
| The big picture | [Architecture](architecture.md) | everything |
| State, rendering, persistence, undo | [state-and-rendering.md](design/state-and-rendering.md) | `store.js`, `main.js`, `util.js` |
| Assist: engines, Ask, questions, approval, memory, commands, files, voice | [assist.md](design/assist.md) | `ai/llm.js`, `ai/chat.js`, `ui/aipanel.js`, `ui/commands.js` |
| The on-device planning engine: breakdown, review, time-blocking, coaching | [planning-engine.md](design/planning-engine.md) | `ai/decompose.js`, `ai/critique.js`, `ai/schedule.js`, `ai/coach.js` |
| Accounts, sign-in and sync | [sync-and-accounts.md](design/sync-and-accounts.md) | `sync.js`, `ui/gate.js`, `ui/save.js`, `worker/trial.sql` |
| Todoist mirror | [todoist.md](design/todoist.md) | `todoist.js` |
| Google Calendar | [google-calendar.md](design/google-calendar.md) | `gcal.js` |
| Incoming: Canvas and Gmail | [incoming.md](design/incoming.md) | `incoming.js`, `canvas.js`, `gmail.js` |
| The Worker (server) | [worker.md](design/worker.md) | `worker/index.js`, `worker/push.js` |
| Reminders, push, offline | [reminders.md](design/reminders.md) | `reminders.js`, `sw.js` |
| Usage metrics and the dashboard | [metrics.md](design/metrics.md) | `metrics.js`, `visit.js`, `dashboard/` |
| Quick add, recurrence, filters | [parsing.md](design/parsing.md) | `nlp.js`, `recur.js`, `filters.js` |
| The guided start and the tour | [onboarding.md](design/onboarding.md) | `ui/onboard.js`, `ui/tour.js` |
| The landing page | [landing.md](design/landing.md) | `index.html`, `landing/` |
| Testing | [testing.md](design/testing.md) | `tests/` |
| The Mac app | [mac-app.md](design/mac-app.md) | `../Taskbook_mac` |

## How it should look and behave: UI/UX specs

From the broadest level to the most granular:

1. [User stories](ui/user-stories.md): who it is for, what they do, acceptance criteria.
2. [Design system](ui/design-system.md): colour, type, spacing, elevation, motion, the mark.
3. [The app shell and its views](ui/app-shell.md): layout, sidebar, top bar, every view, empty states.
4. [Tasks](ui/tasks.md): the row, the details panel, quick add, the palette, pickers, completing.
5. [The Assist panel](ui/assist-panel.md): composer, commands, change cards, approval, questions.
6. [Gate, setup, tour and Settings](ui/setup-and-gate.md): sign-in, the guided start, every Settings tab.
7. [Interactions](ui/interactions.md): keyboard, pointer, drag, undo, toasts, menus, motion, accessibility.

## Reference

- [Defaults](defaults.md): what happens when the user makes no choice, and every limit.
- [Known gaps](known-gaps.md): where the code doesn't yet do what the design says.

## What's next: designs for features not built yet

| Proposal | Why |
|---|---|
| [Field-level sync merge](proposals/sync-merge.md) | Two open devices can overwrite each other's edits today |
| [Assist's questions on the Mac](proposals/mac-assist-questions.md) | The Mac app can't answer a question with a file yet |
| [Forward to Taskbook](proposals/forward-to-taskbook.md) | Email-to-task without Gmail's restricted scope |
| [Outlook and Microsoft 365 calendars](proposals/outlook-calendar.md) | The scheduler can't see Microsoft calendars |
| [Shared projects](proposals/shared-projects.md) | Planning with other people |

## For AI coding agents

[`CLAUDE.md`](../CLAUDE.md) holds the same rules in condensed form, for agents working in this repository.
When the two disagree, fix whichever is wrong in the same change.
