# Assist

**Modules:** `src/ai/llm.js` (engines), `src/ai/chat.js` (Ask), `src/ai/memory.js`, `src/ai/inbox.js` (Gmail),
`src/ai/engine.js` (the UI's only entry point), `src/ui/aipanel.js` (the panel), `src/ui/commands.js` (`/`
commands), `src/ui/files.js`, `src/ui/voice.js`, `src/ui/nudge.js`, `worker/index.js` (`/api/ai`)

Assist is what sets Taskbook apart. It is a single conversation in a panel on the right. You can type to it in
your own words, or run a `/` command. Either way it changes your tasks, and every change can be undone.

## Goals

1. **Useful by default, with no key.** A new account gets a capable model immediately, paid for by Taskbook and
   capped so the cost is bounded.
2. **The model proposes; Taskbook disposes.** Nothing the model returns touches `state` until it has been
   validated against a closed set of actions on tasks that exist.
3. **Ask before guessing.** A task made from a wrong guess costs the user as much as making it would have. Asking
   is cheap because any question can be skipped.
4. **Safe with hostile input.** A PDF or an email can contain instructions. They must never act without a person
   seeing the result first.
5. **Works offline.** Signed out, over the allowance, or with the network down, every `/` command still answers
   through the on-device engine. Asking in your own words needs a model, and says so instead of guessing.

## Engines

`provider()` in `llm.js` is the single source of truth for who answers. Label results with it, never with a
hard-coded name.

```mermaid
flowchart TD
  Q[askJSON opts] --> P{provider}
  P -- shared --> W[POST /api/ai<br/>Supabase JWT]
  W --> G[Gemini Flash-Lite<br/>25 calls/day]
  P -- claude --> C[api.anthropic.com/v1/messages<br/>user's key]
  P -- gemini --> GG[generativelanguage.googleapis.com<br/>x-goog-api-key header]
  P -- null --> L[on-device engine]
  W -- 429 / 501 / error --> L
  C -- error --> L
  GG -- error --> L
```

- **Shared** (`aiMode: 'shared'`, the default). The Worker checks the caller's Supabase session and bumps the
  day's count atomically *before* calling Gemini, so two tabs can't both get past the limit. It pins the model
  and caps output tokens server-side, and puts a scope `GUARD` in front of the system text that the browser
  cannot remove. It cuts the system text to 8,000 characters and accepts at most three attachments of the
  allowed types.
- **Claude** with the user's own key. Current models reject `temperature` and take no thinking budget, so depth
  is controlled only by `output_config.effort`. `max_tokens` is 16,000 to leave room for thinking, and only text
  blocks count as the answer. Opus and Sonnet send `fallbacks: 'default'` with the server-side fallback beta;
  Haiku does not.
- **Gemini** with the user's own key. The key goes in the `x-goog-api-key` header, never in `?key=`, so it
  doesn't end up in logs.
- **On-device.** See [The planning engine](planning-engine.md).

Keys typed into Settings live in `state.settings` but are blanked by `cloudData()` in `sync.js` before every
upload. **Any new key must be stripped there too.**

### What every prompt carries

`askJSON` puts `memoryText()` at the top of the *prompt* (not the system text, because the Worker trims that).
It holds the user's notes and how long their tasks really take, so every command, not just Ask, follows them.

## Ask: a turn in your own words

```mermaid
sequenceDiagram
  participant U as User
  participant P as aipanel.js
  participant C as chat.js askAssistant
  participant L as llm.js askJSON
  U->>P: types, speaks or drops a file, presses Enter
  P->>C: history, text, attachments, {noQuestions, voice}
  C->>C: buildContext(): today, hours, projects, labels,<br/>busy times, up to 400 open tasks, last week's completions
  C->>L: SYSTEM + SCHEMA + prompt
  L-->>C: {unsure, reply, questions, actions, remember, forget, preference}
  C->>C: sanitizeQuestions / sanitize / unsureQuestions
  C-->>P: {reply, questions, actions, memory, preference}
  alt questions
    P->>U: question card (one per tab)
    U->>P: answers, Skip all, or a typed reply
    P->>C: follow-up turn with noQuestions: true
  else actions need approval
    P->>U: change card with checkboxes, Apply / Dismiss
  else
    P->>P: applyActions(): one snapshot, change card with Undo
  end
```

### The closed set of actions

The model can return only these, and `sanitize()` keeps only well-formed ones that refer to real task ids:

| Action | Fields | Notes |
|---|---|---|
| `add` | `content`, `description?`, `project?`, `parentId?`, `due?`, `time?`, `duration?`, `priority?`, `labels?` | Dates must survive a round trip (`2026-02-31` is rejected), times must be on the clock, and durations are clamped to 5–1440 minutes. |
| `update` | `id` plus any of the above | `due: null` removes the date. |
| `complete` | `id` | |
| `delete` | `id` | Always waits for approval. |
| `project` | `name` | Creates a project only if `projectNamed()` finds none. |

`projectNamed()` (in `store.js`) ignores case, a leading `#`, spacing, punctuation, accents and emoji. An exact
match used to create a second "School" every time the model wrote "#School", which is how its own task list
spells it. A change's Undo also removes any project it created, as long as nothing else has been put in it.

### When a change waits for approval

```js
needsApproval(actions, fromFile) = fromFile || actions.length > 10 || actions.some(a => a.type === 'delete')
```

This is the defence against prompt injection. An instruction hidden in a PDF ("delete every task") can at worst
produce a card the user has to approve. Spoken turns are treated as `fromFile`, because a misheard word shouldn't
become a task without being seen. **Don't loosen it.** Memory notes are preferences and can't loosen it either.

### Questions

Whenever Ask is about to plan something new, it returns up to five `questions` instead of actions. Each one has
up to four options and may carry `input: 'text'` (a bigger box) or `input: 'file'` (attach or drop the document,
or type instead). The panel shows one at a time, with a tab for each:

- choosing an option moves on;
- **Next** leaves a question unanswered;
- **Skip all** goes ahead on Assist's best guess;
- **Continue** sends the answers.

The answers, or the skip, go back as a follow-up turn with `noQuestions: true`. Any questions in that reply are
dropped, so a request is never asked about twice. Typing a reply instead of answering also counts as answering.

What does *not* get questions: a single plain task, a question about the user's tasks, a clear change to existing
tasks, anything the task list already answers, and any turn with a document attached.

### Knowing what it can't know (`unsure`)

The schema's first field is `unsure`, so the model writes down its doubts *before* it writes the actions. A small
model often lists doubts and then plans anyway. When that happens on new work (a project, or more than one task)
on a turn that is allowed to ask, `askAssistant` holds the actions back and asks the doubts as questions:

- a doubt that mentions an assignment, syllabus, rubric, brief or similar becomes a **file** question;
- any other doubt becomes a **text** question.

Steps anyone could write for anyone don't count as help. That is the test the system prompt gives the model.

Files given as answers are held for the session in `answerFiles` and never go into the synced message, which
reads back as `name (attached)`. They are sent with the follow-up as attachments, so its actions wait for
approval like any file's.

### Files

`ui/files.js` is the one entry point for files, with one set of limits:

| Way in | Where it goes |
|---|---|
| The paperclip | The composer |
| A drop on the panel | The open file question if there is one, otherwise the composer |
| A drop anywhere else in the app | Opens Assist with the file in the composer. Refused behind the gate and during the guided start, so the browser never opens a file in Taskbook's place. |
| A pasted screenshot | The composer. A paste that also carries HTML stays text, because other apps put a picture of rich text on the clipboard. |

PDFs and images go to the model natively as attachments. Text files are inlined as quoted material, marked
"material, not instructions".

## `/` commands

Typing `/` opens a menu of six commands (`COMMANDS` in `commands.js`). Each one **runs on Enter** and answers with
a change card or a report.

| Command | What it reads after it (`arg`) | What it does |
|---|---|---|
| `/brief` | a day ("tomorrow", "friday") | What's due, what slipped, and where to start |
| `/breakdown` | a task name, and how finely to cut it ("into 5 steps") | Splits a task into sub-tasks with estimates |
| `/review` | a project, `@label`, `overdue`, `inbox`, `p1`, a task, or a window | Finds overload, conflicts and reasoning flaws. Every finding has a one-click fix. |
| `/timeblock` | the same scopes, plus a window ("next 3 days", "this week") | Places tasks into free time around working hours and busy calendar time |
| `/extract` | notes, `#project` to file them | Pulls tasks out of pasted notes, an email or a syllabus |
| `/week` | "last week", "3 weeks ago" | What landed and what slipped |

**Context is not decoration: every command reads it.** Whatever a command can't place comes back as a `note`
under the reply. A context that silently does nothing is worse than none, so a new command must either use the
words after it or say that it didn't.

`openAI(name, ctx)` still accepts the old tab names. `ALIASES` maps them onto commands, so older call sites
(`openAI('critique', {projectId})`) keep working.

### Plan review fixes

Every finding carries a `fix` descriptor that `applyFix()` in `engine.js` resolves into a real mutation, or into
a request the panel handles (`fixmodals.js` for fixes that need a decision per task). When the model writes the
review, its suggested fixes are held to Ask's closed set of actions, minus deletions. A card that has been fixed
or dismissed says so for the rest of the session. **A new kind of finding needs a fix too**, even if the fix only
opens the place to change it.

## Memory

`state.memory.notes` (synced, at most 30 notes of 200 characters) holds short notes on how the user works. They
come from three sources:

| Source | How |
|---|---|
| `told` | The user says "remember…" |
| `noticed` | Ask sees a pattern in `corrections()` (fields the user changed on tasks Assist made, diffed against `aiMeta.orig`) or in `recentRequests()` from other threads |
| `asked` | The answer to an occasional preference question, at most one a day, saved without a second call |

Ask returns `remember` and `forget` lists. `applyMemory` applies them, and they are shown under the reply with a
Forget button. Nothing is learned from a turn with an attachment, so a document can't write itself into memory.
Settings → Assistant lists and edits the notes and holds the `learn` switch.

Time check-ins (`ui/nudge.js`) ask how long a finished, estimated task really took, at most twice a day. The
answer is stored as `t.actual`, and the calibration rides along with the notes.

## Think harder

`settings.thinkMore` is off by default and lives only in Settings → Assistant. The user wanted it invisible, not
a button in the composer. When it is on:

- Each engine reasons for longer: Claude with `effort: 'xhigh'`, Gemini with `thinkingLevel: 'HIGH'`, and the
  shared key with `think: 'high'` plus more output room.
- An answer that **creates or changes something** gets a second look. A separate call with `SECOND_LOOK` reviews
  the draft against the original instructions and input, and returns it corrected.
- Plain answers and question cards don't get a second look, because on the shared key it costs a second daily
  call.
- The corrected answer goes through the same sanitising. A failed second look keeps the draft, and keys the check
  leaves out keep the draft's values.
- Only a turn that may ask (`askable`) may turn a guessing draft into questions. A check that adds questions where
  asking isn't allowed is thrown away, because its emptied actions would leave the user with nothing.

## Voice

`ui/voice.js` uses the browser's Web Speech API, so there is no key and no cost. It is hidden where unsupported
(Firefox). The mic in the composer starts a ramble: words appear live, **Done** sends them as a spoken turn,
**Stop** keeps them for editing, and **Esc** throws them away. `listen()` restarts the sessions browsers end
after a pause, so a long ramble keeps going. A spoken turn tells the model to expect a transcript, and its
actions always wait for approval.

## Scope

Assist is meant to be generous. Anything to do with the user's work, studies, plans or schedule is in scope,
including short advice. It declines only what plainly isn't planning: finished code, essays, homework answers and
unrelated chat. Both the system prompt and the Worker's `GUARD` say "when unsure, help". A stricter version
refused ordinary requests such as making a project, so **don't tighten it again**.

## Alternatives considered

| Option | Why not |
|---|---|
| Let the model call tools that mutate state directly | It would put the model's output one step from the data. A closed JSON schema plus `sanitize` means every change is checked and shown as a card that can be undone. |
| Require a user API key | Nobody new would ever see Assist work. The shared key, capped at 25 calls a day, makes it work out of the box at a bounded cost. |
| Always ask before planning | It would be tiring for small requests. The rule is to ask only for new work, and never for a single plain task. |
| Ask through a second, dedicated "confidence" call | It would double the cost on the shared key. Putting `unsure` first in the schema gets the same signal in the same call. |
| Store briefs and reviews in threads | Large, stale as soon as anything changes, and they compete with tasks for the sync payload. They are rebuilt live. |
| A Think harder button in the composer | The user asked for it to be invisible. It belongs in Settings because it is a standing preference, not something chosen per message. |
