# The Assist panel

**Modules:** `src/ui/aipanel.js`, `src/ui/commands.js`, `src/ui/files.js`, `src/ui/voice.js`,
`src/ui/fixmodals.js`. Behind it: [Assist](../design/assist.md).

## User stories

- As a student with a syllabus, I drop the PDF on Assist and get the semester's assignments as tasks, shown to me
  before anything is added.
- As someone with too much on, I type "push everything that isn't urgent to next week" and it happens, with
  Undo.
- As a planner, I type `/timeblock this week` and my week is placed around my meetings.
- As someone who doesn't know what a piece of work involves, I am asked the two or three things that decide it,
  and I can skip them.

## Layout

```
┌──────────────────────────────────────────┐
│ ✦ Assist   Thread title        🕘  ＋  ✕ │  header: history, new chat, close
├──────────────────────────────────────────┤
│                                          │
│   You: plan my history essay             │  the thread, scrolled so the latest
│                                          │  question sits at the top
│   Assist: Before I make these…           │
│   ┌ question card ─────────────────────┐ │
│   │ [1] [2] [3]                         │ │
│   │ What does the assignment ask?       │ │
│   │ [📎 Attach it, or drop it here    ] │ │
│   │ [Or paste it, or describe it…     ] │ │
│   │               Skip all   Next →     │ │
│   └─────────────────────────────────────┘ │
│   Useful? 👍 👎                            │
├──────────────────────────────────────────┤
│ [Brief me on today] [Time-block my day]  │  suggestion chips, per view
│ ┌──────────────────────────────────────┐ │
│ │ Ask about your tasks, or tell me what│ │  composer
│ │ to change…                           │ │
│ │ 📎 🎤   Type / for actions     [Send] │ │
│ └──────────────────────────────────────┘ │
└──────────────────────────────────────────┘
```

- 440 px wide, fixed to the right edge on `--assist-bg`, full width below 900 px.
- It enters with `enter()` (sliding in on `--spring`) and leaves with `leave()`. Reopening mid-exit reverses from
  where it is.
- **Esc closes it, even mid-sentence.** The draft comes back on reopening. The panel's fields keep keys away from
  the global shortcuts, so they handle Esc themselves.
- `A` and the Assist button open it ready for a question, in a project too. It reviews a plan only when asked:
  `/review`, or a control that opens the review (Review plan, Review this plan, a project's progress button).

### Header

| Control | Behaviour |
|---|---|
| Thread title | The first user message, cut to 60 characters |
| 🕘 Chat history | A list of up to 20 threads, newest first, each with a delete button (asks first) |
| ＋ New chat | Starts an empty thread |
| ✕ Close | Same as Esc |

## The composer

| Element | Spec |
|---|---|
| Field | A 2-row textarea that grows to 180 px. Placeholder: "Ask about your tasks, or tell me what to change…". Enter sends; Shift+Enter is a new line. |
| Suggestion chips | Three per view: Today → *Brief me on today*, *Time-block my day*, *What's overdue?*; Inbox → *Triage inbox*, *Time-block tomorrow*, *Review plan*; Upcoming and Planner → *Time-block my week*, *Review plan*, *What's overloaded?*; a project → *Review plan*, *Break into phases*, *Time-block the project*; Insights → *Review the week*, *What slipped?*, *Review plan*. A chip runs its command, or asks its question. |
| 📎 Attach | Opens the file picker (PDF, images, text) |
| 🎤 Talk | Starts a voice ramble (hidden where unsupported) |
| `/` button and hint | "Type / for actions" |
| Send | Lime fill: one of the few places lime appears |
| File chips | One per attached file, each with ✕ |

### Picking a command is a two-step

1. Typing `/` opens the menu of six commands, each with a title and a description. It narrows as the user types:
   a letter or two matches only the command name; three or more also match titles and descriptions.
2. **Tab, Enter or a click** locks the top match in as a **lime-outlined chip** and closes the menu. Typing a whole
   command name (`/brief`) followed by a space does the same.
3. What is typed next is **context**. The placeholder changes to the command's `arg` ("a day — 'tomorrow',
   'friday' — or press Enter to run").
4. **Enter runs it.** Esc, or Backspace against the chip, takes the chip off.

### Dropping and pasting files

- Dragging a file over the panel shows a dashed outline and the hint "Drop to attach: PDFs, images, text".
- If a question is open and asks for a file, dropping on it outlines that question instead, and the file becomes
  its answer.
- Dropping a file anywhere else in the app opens Assist with the file attached.
- Pasting a screenshot attaches it. A paste that also carries HTML stays text.

### Voice

While listening, the field is read-only, its placeholder reads "Listening… say everything you need to do", and the
words appear live. **Done** sends them as a spoken turn (tagged "Spoken"), **Stop** keeps them for editing, and
**Esc** throws them away.

## Messages

| Kind | What it shows |
|---|---|
| User turn | The text, any file names, and a "Spoken" tag if dictated |
| Thinking | Three dots, while waiting. This is the only time the thread scrolls to its end. |
| Reply | Markdown (bold, lists, links). When an answer arrives, the thread scrolls so its question is at the top, so a long report reads downward. |
| **Change card** | See below |
| **Approval card** | See below |
| **Question card** | See below |
| Memory row | "Remembered: “…”" under the reply with **Forget** (which turns it into "Forgotten: “…”"), and "Forgot: “…”" for notes the reply removed |
| Note | What a command couldn't use from its context, in muted text under the reply |
| Rate row | "Useful? 👍 👎" under the **latest** answer only. 👎 then offers four reasons: *It got something wrong*, *It didn't do what I asked*, *It was too slow*, *Something else*. "Thanks for saying." afterwards. |

### The change card

What a command, or an Ask turn that changed tasks, shows:

```
┌───────────────────────────────────────────────────┐
│ 8 unscheduled  →  8 blocks             11h 30m    │  from → to (mono), and a count
│ • Draft intro · Thu 9 AM–10:30 AM                  │  three examples
│ • Outline argument · Thu 2 PM–3 PM                 │
│ • Find sources · Fri 10 AM–11:30 AM                │
│ + 5 more                                           │
│                              Show all     Undo     │
└───────────────────────────────────────────────────┘
```

- **Show all** swaps the preview for per-item editing: "Edit, re-time or remove any of these." Each task row has
  its title (editable), estimate and date chips, Open, and ✕ (Remove this one). For time blocks, each row shows its
  session and ✕ sends it back to the backlog. The footer then offers **Undo all**.
- **Undo** reverses exactly this change, from the card's own record (`{created, before}`), however long ago it
  was. The card then reads "undone" and loses its buttons.
- The card's buttons never move the thread's scroll position.

### The approval card

Used when `needsApproval` holds: anything from a file or from speech, any deletion, or more than 10 changes.

- One line per action, written by `describe()`: **Add** "Read chapter 3" · Fri · 1h · #History; **Change**
  "Essay" → to Mon; **Delete** "Old task".
- Each line has a checkbox, ticked by default.
- **Apply** applies the ticked ones as one undoable change, and the card becomes a change card. **Dismiss**
  discards them.

### The question card

- **Tabs** `1 2 3…` across the top, one per question, showing which are answered.
- One question at a time: a short header, the question, then its options as buttons (with descriptions under
  them). A multi-choice question says "Pick any".
- **Something else…**, a text field for any question with options. A question with `input: 'text'` shows a
  bigger box ("In your own words…"). One with `input: 'file'` shows a drop zone with **Attach**, plus a field
  ("Or paste it, or describe it…").
- Picking an option moves to the next question. **Next** leaves this one unanswered.
- **Skip all** (or **Skip** when there is one question) lets Assist go ahead on its best guess.
- On the last question, **Continue** sends the answers.
- Typing in the composer instead of answering counts as answering.
- **Continue** is disabled on the last question until at least one question has an answer.
- Once answered, the card collapses to each question with its answer. Skipped, it reads "Skipped. Going with my
  best guess." Answered by typing instead, it reads "Not answered."

## Plan review output

`/review` shows findings as cards, ordered by severity, each with a severity dot (high red, medium amber, low
neutral), a title, an explanation, the evidence, and **a one-click fix**. A fix that needs a decision per task
opens a dialog (`fixmodals.js`): rewrite vague titles, cut a plan back to the time available, or clear out stale
tasks. A card that has been fixed or dismissed says so for the rest of the session.
