# Proposal: field-level sync merge

**Status:** proposed, not built. **Closes:** [Known gap 1](../known-gaps.md#1-two-open-devices-can-overwrite-each-other).
**Touches:** `src/sync.js`, `src/store.js`, the Mac app's `Sync/Account.swift`.

## Problem

Sync uploads the whole blob, and the last writer wins. Two devices open on the same account, each editing before
it has pulled the other's change, will lose one side's edits. A typical case: a laptop and a phone both open, a
task completed on the phone, and a new task typed on the laptop 20 seconds later. The laptop's upload doesn't
contain the completion, so the task comes back.

## Goals

1. Two devices' edits to **different** tasks (or different fields of one task) both survive.
2. Edits to the **same field** resolve predictably: the later edit wins, and nothing is lost silently beyond that
   field.
3. Deletions win over edits made before them, and lose to edits made after them.
4. Offline still works, with no server-side logic beyond what Supabase already does.
5. The Mac app and old clients keep working while they catch up.

## Non-goals

- Real-time collaboration between different people. See [shared projects](shared-projects.md).
- Merging inside a text field (character-level). A description edited on two devices takes the later one.

## Design

### 1. Per-field clocks

Each record (task, project, section, label, filter) gets an optional `_v` map from field name to a hybrid logical
clock:

```js
t._v = { content: '1731430000123:a1', due: '1731430044555:a1', completed: '1731430102000:b7' }
//        ^ ms since epoch : device id (random, per browser, in localStorage)
```

- Every mutation in `store.js` stamps the fields it changes. `updateTask(id, patch)` stamps
  `Object.keys(patch)`. That is one line in each mutation, and a test checks every exported mutation does it.
- The device id breaks ties, so two edits in the same millisecond still resolve the same way on every device.
- A clock never goes backwards on a device: `max(Date.now(), lastStamp + 1)`. This guards against clock skew in
  a single direction.

### 2. Tombstones

A deletion leaves `{id, _deleted: stamp}` in `state.tombstones` for 30 days, so a device that still has the record
knows it was deleted (and when) rather than re-adding it.

### 3. Merge on pull, check on push

```mermaid
sequenceDiagram
  participant A as Device A
  participant S as Supabase
  A->>S: select data, updated_at
  S-->>A: cloud blob (cloudAt)
  A->>A: merge(local, cloud) field by field
  A->>S: update … where updated_at = cloudAt (conditional)
  alt someone wrote in between (0 rows)
    A->>S: select again, merge again, retry (max 3)
  else
    S-->>A: new updated_at
  end
```

- `merge(local, cloud)` walks each collection by id. For each field present in either copy, the value with the
  later `_v` stamp wins. A field without a stamp (old data) counts as stamp 0, so any stamped edit beats it.
- A record in a tombstone with a later stamp than every field of the live copy is deleted. Otherwise it lives.
- `push()` becomes **conditional**: an update with `eq('updated_at', cloudAt)`. A row that changed in between
  returns zero rows, and the device pulls, merges and tries again. This closes the race without a server function.
- `reconcile()` keeps its first-sign-in question. Merging two unrelated workspaces is not what someone choosing
  "Keep this browser's" expects.

### 4. Pull more often while two devices are active

Supabase Realtime on the user's own row (RLS already restricts it) tells an open tab that another device wrote.
The tab then pulls at once, instead of waiting until it next becomes visible. This shrinks the window; the merge
makes the window harmless.

## Size

About 60 bytes per changed field. On a 500-task workspace with every field edited at least once, that is under
200 KB more. In practice it is far less, because most fields are never edited after creation. Tombstones older
than 30 days are dropped on save.

## Compatibility

- `_v` and `tombstones` are **added** fields, so old web clients and the Mac app keep them (the Mac keeps unknown
  fields by design). An old client that edits without stamping simply loses ties to stamped clients, which is no
  worse than today.
- The Mac app needs the same merge before it is safe there. Until then, the web's conditional push still protects
  the web side.

## Testing

- Unit: `merge()` on generated pairs of edits, including same-field conflicts, deletion vs edit in both orders,
  and unstamped legacy data.
- Property test: for random edit sequences on two simulated devices, merging in either order gives the same
  result (commutativity), and merging twice changes nothing (idempotence).
- Integration: two headless Chrome pages on one fake account. Complete a task on one and add a task on the other
  within a second, then check both survive on both.

## Alternatives considered

| Option | Why not |
|---|---|
| A CRDT library (Automerge, Yjs) | A large runtime dependency, against the project's no-dependency rule, and a binary format the Mac app couldn't read without porting it. |
| One row per task in Postgres | The right long-term shape for shared projects, but it rewrites sync, the Mac app's sync and RLS all at once. The per-field merge keeps the blob and fixes the bug. |
| A server-side merge function | Needs logic in Postgres or the Worker for every write. The conditional update gets the same safety from the client. |
| Last-writer-wins per record (not per field) | Simpler, but a rename on one device and a completion on the other would still lose one. |

## Open questions

- Should a conflict on the same field ever be surfaced (for example, "This task was renamed on another device")?
  Proposed: no, except for descriptions over 200 characters, where losing a long edit would hurt.
- Do Assist threads need merging? Proposed: merge by thread id, and append messages by id, since messages are
  never edited after they are written except for status.
