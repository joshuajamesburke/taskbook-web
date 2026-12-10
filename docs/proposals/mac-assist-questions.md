# Proposal: Assist's questions on the Mac

**Status:** proposed, not built. **Closes:** [Known gap 5](../known-gaps.md#5-the-mac-app-lags-behind-assists-question-types).
**Repository:** `../Taskbook_mac` (`Assist/Assist.swift`, `Views/AssistPanel.swift`). The web is the reference:
[Assist](../design/assist.md#questions), [the panel](../ui/assist-panel.md#the-question-card).

## Problem

The web's Ask now asks in the form that gets the answer. A question may carry `input: 'text'` (only the user's
own words will do) or `input: 'file'` (the answer is in a document), and a model that lists doubts in `unsure`
but plans anyway has its actions held back and its doubts asked. The Mac app's prompts are generated from the
web's, so it receives these fields today, but:

- every question shows the same options-plus-one-line layout;
- a file question can't be answered with the file, which is the one answer it asked for;
- `unsure` is ignored, so the Mac creates tasks the web would have asked about first.

The same request therefore behaves differently on the two clients, which the Mac's own rules forbid.

## Design

### Assist.swift (logic)

Port three pieces of `askAssistant` exactly:

1. **`sanitizeQuestions`** keeps `input` only when it is `"text"` or `"file"`.
2. **`plansNew(actions)`**: true when there is a `project` action, or more than one `add`.
3. **The hold:** if asking is allowed, no questions came back, `plansNew` is true, and `unsure` is non-empty,
   replace the questions with the doubts (up to 5, 200 characters each), empty the actions, and set the reply to
   "Before I make these, a few things I'd only be guessing at:". A doubt that matches the `DOCUMENT` word list
   (assignment, syllabus, rubric, brief…) becomes a file question; any other becomes a text question.

These are pure functions, so their tests can use fixtures generated from the web, as quick add's do: add the
cases to `Tests/Fixtures/generate.mjs`.

### AssistPanel.swift (UI)

| `input` | Mac control |
|---|---|
| none | As today: options as buttons, plus "Something else…" |
| `text` | A multi-line `TextEditor`, 3 lines tall, placeholder "In your own words…" |
| `file` | A drop zone ("Drop the file here, or choose it") that accepts PDF, PNG, JPEG, WebP, GIF and plain text, through `.onDrop` and an `NSOpenPanel` button, plus a one-line field "Or paste it, or describe it…" |

Files given as answers are held in memory for the session, keyed by message id and question index, as the web's
`answerFiles` does. They are **never written into the synced message**, which records `name (attached)` only, so
the account's document stays small and the web reads the thread correctly. The follow-up turn sends them as
attachments, so its actions wait for approval, exactly as `needsApproval(actions, fromFile: true)` requires.

Also the panel as a whole should accept a file dropped on it, attaching it to the composer. That matches the
web's drop target and gives the file question a natural home.

## Compatibility

Nothing changes in the stored shapes: `input` is already an optional field on a stored question, and the answer
text format matches the web's. A thread started on one client and continued on the other reads the same on both.

## Testing

- Fixture tests for `sanitizeQuestions`, `plansNew` and the hold, generated from the web's functions.
- A snapshot (`--snapshot`) of each question type, in light and dark.
- A UI test that answers a file question with a PDF, and checks the follow-up request carries it as an attachment
  and its actions come back as a pending approval card.

## Alternatives considered

| Option | Why not |
|---|---|
| Strip `input` and `unsure` from the Mac's generated prompts | The two clients would then ask differently for the same request, and lose the main gain of the web change. |
| Answer file questions with a text description only | It works, but the user has the document. Asking them to summarise it is the work Assist exists to save. |
