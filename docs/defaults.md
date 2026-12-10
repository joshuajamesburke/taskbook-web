# Defaults

What happens when the user makes no choice. Most of these live in `DEFAULT_SETTINGS` in `src/store.js`;
`applyPersisted` lays the saved settings over them, so **a setting added later gets its default on every existing
account automatically.** Changing an *existing* default does not reach existing accounts, because their saved
settings already hold the old value. To move one, do what `aiMode` does: record whether the user chose
(`aiModeChosen`) and migrate only those who didn't.

## Settings (`state.settings`, synced)

### Look and calendar

| Setting | Default | Notes |
|---|---|---|
| `theme` | `'light'` | `'dark'` and `'system'` (follow the OS) are the alternatives. |
| `weekStart` | `1` (Monday) | `0` is Sunday. |
| `showCompleted` | `false` | Completed tasks are hidden from lists. They appear in Completed and Search. |
| `smartSort` | `true` | **Not read anywhere.** Smart ordering is the Sort menu's "Smart (urgency)". See [Known gaps](known-gaps.md). |
| `dailyGoal` / `weeklyGoal` | 5 / 30 tasks | Insights' targets. |

### Working hours (used by the scheduler and the brief)

| Setting | Default | Why |
|---|---|---|
| `workDays` | Monday–Friday (`[1,2,3,4,5]`) | |
| `workStart` / `workEnd` | 09:00 / 17:30 | A common office day. The guided start replaces it from the user's answer. |
| `lunch` | 12:30, 45 min | Never scheduled over. |
| `dailyCapMin` | 390 min (6.5 h) | A realistic day is less than the whole window. The guided start sets it to ¾ of the chosen window. |
| `deepWorkCapMin` | 240 min | About four hours of deep work a day is a widely cited ceiling. |
| `breakMin` | 10 min | Buffer after each block, so back-to-back blocks don't overrun. |

### Assist

| Setting | Default | Notes |
|---|---|---|
| `aiMode` | `'shared'` | Taskbook's key, 25 calls a day. Signed out or over the limit, the on-device engine answers. `aiModeChosen` records that the user picked one, so moving the default never overrides a choice. |
| `model` | `claude-opus-5-5` | Only used with the user's own Claude key. Retired ids map to their successors on load. |
| `geminiModel` | `gemini-3.5-flash-lite` | Only used with the user's own Gemini key. |
| `apiKey`, `geminiKey` | `''` | Never uploaded. |
| `autoCritique` | `true` | A once-a-session structural review of projects with deadlines; speaks only for high-severity problems. |
| `thinkMore` | `false` | Think harder: longer reasoning and a second look. Off because on the shared key it can cost a second daily call. |
| `learn` | `true` | Assist may note habits from corrections and follow-ups. |
| `askActuals` | `true` | Time check-ins after finishing estimated tasks, at most twice a day. |

### Reminders

| Setting | Default | Notes |
|---|---|---|
| `remindBefore` | 10 min | Before a timed task or a block. `null` is off. A task's own `remind` wins. |
| `remindBlocks` | `true` | Blocks get reminders as well as timed tasks. |
| `remindDaily` | `'08:00'` | The morning summary. `''` is off. An empty day sends nothing. |
| Notifications on this device | **Off until allowed** | The browser's permission is per device. Taskbook offers once, at the first reminder it could have shown. |

### Integrations

| Setting | Default | Notes |
|---|---|---|
| `todoistProjects` | `[]` | Nothing is mirrored until projects are ticked. |
| `gcalBusy` | `true` | Plan around busy time once Calendar is connected. |
| `gcalTimedTasks` | `true` | A task with a time gets its own event. |
| `gcalCalendars` | `[]` | Empty means the calendars shown in Google. |
| `gcalCalendarId` | `null` | Created on first sync, then shared across devices. |

### Accounts, privacy and prompts

| Setting | Default | Notes |
|---|---|---|
| `metrics` | `true` | Feature counts, numbers only. Each account is told once (`metricsSeen`). Off deletes what was recorded. |
| `onboarded` | `false` | The guided start runs once for an account with no tasks. |
| `tour` | not set → shown | The Assist tour card appears after the guided start, until finished or hidden. |
| `npsAsked` | `false` | The recommend question appears on the third day of use, at most three times. |

## New things

| Thing | Default |
|---|---|
| A new account | An empty Inbox and nothing else. `taskbook.demo()` loads the demo workspace on request. |
| A task with no project | The Inbox |
| A task | Priority 4 (none), no date, no estimate, no labels, at the end of its list |
| A project | Colour charcoal, List view, no deadline or goal, at the end of the tree |
| A label | Colour sky |
| A filter | Colour indigo |
| A course project from Canvas | The next colour in indigo, teal, tomato, amber, violet, green, sky, pink |
| Assist's `@canvas` / `@email` labels | Tomato / sky, created on first accept, reused afterwards |

## Views

| | Default |
|---|---|
| Opening view | Today |
| Upcoming's layout | Calendar, week range |
| A project's layout | The project's own `view` (List), unless changed per device |
| Sort | Manual order |
| Group | Sections |
| Sidebar width | 256 px (per device) |
| Sections | Expanded |

## When a value is missing

| Missing | What happens |
|---|---|
| A task's estimate | The scheduler and plan review estimate it from the title's archetype (`estimateMinutes`). Daily load counts it as 30 min. |
| A task's energy | Inferred from its archetype (meetings social, errands light, writing and building deep), or by length (60 min or more is deep). |
| A date phrase with no year | This year, or next year if that date has passed |
| A recurrence with no date | Starts today |
| A due time in Canvas of 23:59 or midnight | Kept as a date only |
| A connection to Google Calendar | Busy times are empty, and blocks stay in Taskbook only. |
| A model (signed out, over the limit, failed) | The on-device engine answers, and the reply says so. |
| The network | Everything works on the local copy. Uploads, Todoist and Calendar catch up when it is back. |

## Limits

| Limit | Value | Why |
|---|---|---|
| Shared Assist calls | 25 per account per day; 15 on a trial | Bounds the cost of the shared key. A trial needs no address, so it gets less, still enough to plan a week and take the tour |
| An unsaved trial is kept | 30 days without a session used | Then `delete_stale_trials` removes it and anything that points at it |
| Tasks sent to the model | 400, by relevance | Keeps prompts within budget on large workspaces |
| Conversation history sent | 12 turns | |
| Changes applied without approval | 10 | More waits for a yes |
| Questions per turn | 5, each with up to 4 options | |
| Attachments per shared call | 3, PDFs and images, 10 MB | Worker limits |
| Assist threads | 20 threads × 80 messages | They share the synced blob with tasks |
| Memory notes | 30, 200 characters each | |
| Undo snapshots | 60 per session | |
| Activity kept | 500 in memory, 400 saved | |
| Time block | 25–90 min per session | |
| Scheduling horizon | 14 days | |
| Gmail scan | Last 3 days of the primary inbox, 15 emails, every 6 h | One model call per scan with new email |
| Canvas check | Every 30 min while open | |
| Todoist poll | Every 30 s while open | |
| Calendar poll | 1 → 3 → 10 → 30 min, backing off when idle | About 4 requests an hour idle |
| Reminders uploaded | The next 7 days, 100 at most | |
