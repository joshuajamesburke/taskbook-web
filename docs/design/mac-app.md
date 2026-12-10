# The Mac app

**Repository:** `../Taskbook_mac`, a native SwiftUI app (Swift 6, macOS 26, no third-party packages).

The Mac app is the same product on the same account: the same tasks, the same Assist, the same look. It signs in
to the same Supabase project, reads and writes the same `taskbooks.data` blob by the same sync rules, stores
Assist threads in the same message shape, and calls the same `/api/ai`. **The web app is the reference for
behaviour.** When the two disagree, the web is right.

## Sharing one document safely

```mermaid
flowchart LR
  W["web app<br/>state → persisted()"] -- upsert whole blob --> R[(taskbooks.data)]
  M[Mac app<br/>JSON tree, rest kept] -- upsert whole blob --> R
  R --> W
  R --> M
```

The account's document carries much that the Mac app doesn't model: calendar and Todoist links, Incoming, time
blocks, memory, settings. If the Mac decoded it into fixed structs, its next save would drop all of that and
damage the web's data. So **the Mac keeps the blob as a JSON tree**: thin wrappers over each task's raw
dictionary, plus everything else in `rest`, untouched. A round-trip test there guards it.

The consequence for this repository: **changing what an existing field means breaks the Mac app's reading of
every account.** Adding an optional field is safe.

## What is copied from here, and must be carried over

| Here | There | How it is kept in step |
|---|---|---|
| `SYSTEM` and `SCHEMA` in `ai/chat.js` | `Assist/Prompts.swift` | **Generated.** The script is in the Mac repo's `CLAUDE.md`. Never edit `Prompts.swift` by hand. |
| `nlp.js` | `Core/QuickAdd.swift` | A Swift port, checked against fixtures made by running this file: `node Tests/Fixtures/generate.mjs ../Taskbook_web` there, then its tests. |
| `recur.js` | `Core/Recurrence.swift` | The same, with fixtures. |
| The shapes of a task, project, section, thread message and action | the Mac's model wrappers | By hand. Add optional fields only. |
| The rules in `sync.js` | `Sync/Account.swift` | By hand, rule for rule. |
| `sanitize`, `needsApproval`, `applyActions` in `chat.js` | `Assist/Assist.swift` | By hand. |

## Where the Mac app is behind

The web app has features the Mac app doesn't have yet. Its data survives them because of the JSON tree, but the
user experience differs:

- **Assist's `input: 'text' | 'file'` questions and the `unsure` hold.** The prompts are regenerated, so the model
  may ask for a document, but the Mac shows every question the same way: its options plus a one-line "Your
  answer" field. There is no way to attach the document, and a model that plans anyway after listing its doubts
  isn't held back. Designed in [proposals/mac-assist-questions.md](../proposals/mac-assist-questions.md).
- Incoming (Canvas and Gmail), Google Calendar, Todoist, reminders and the guided start live only on the web. The
  Mac shows their effects (tasks, time blocks) because they are in the shared blob.
- Voice input and Think harder are web-only.

## Alternatives considered

| Option | Why not |
|---|---|
| Wrap the web app (Electron or a WebView) | The point of the Mac app is native feel: real menus, real keyboard handling, system text. A wrapper looks native on day one and drifts after that. |
| Share code through a cross-platform core | It would need a build step and a second language toolchain on the web side. Copying three small, well-tested files, with fixtures to check the ports, is cheaper. |
| A separate document for the Mac | Two sources of truth for one person's tasks would need a merge between them. One blob and one set of rules avoids that. |
