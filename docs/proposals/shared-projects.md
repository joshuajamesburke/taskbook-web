# Proposal: shared projects

**Status:** proposed, not built. **Depends on:** [field-level sync merge](sync-merge.md).
**Touches:** Supabase schema, `src/sync.js`, `src/store.js`, the sidebar, the task row, Settings.

## Problem

Taskbook is single-person. A group project at school, or a launch at work, means retyping tasks into another tool,
or sharing a screenshot of a plan that is out of date by the afternoon. Planning *with* someone is the most common
thing a personal planner can't do.

## Goals

1. Share one project with specific people by email. They see its tasks in their own Taskbook, beside their own.
2. Anyone in it can add, edit and complete its tasks, and assign a task to a member.
3. **Each person's planning stays theirs.** Time blocks, reminders, day order and Assist's memory are personal,
   even on a shared task.
4. Private projects stay private: sharing one project exposes nothing else.

## Non-goals

- Public links, comments with mentions, or permissions finer than member and owner.
- Real-time co-editing of a single description.

## Design

### Data: shared projects leave the blob

The personal blob can't be shared without sharing everything in it, so a shared project moves into its own rows:

```sql
create table public.shared_projects (
  id uuid primary key, owner uuid references auth.users, data jsonb, updated_at timestamptz
);
create table public.project_members (
  project_id uuid references shared_projects, user_id uuid references auth.users,
  role text check (role in ('owner','member')), primary key (project_id, user_id)
);
-- RLS: a member can select and update shared_projects rows whose id is in their memberships
```

`shared_projects.data` holds that project's `{project, sections, tasks}` with the same shapes as the personal blob,
merged by the same per-field rules as [sync-merge](sync-merge.md). Personal fields on a shared task (`timeBlock`,
`dayOrder`, `remind`, `gcal`, `todoist`) are stored in the member's own blob, keyed by task id, so one person's
plan never moves another's.

### Client

- `sync.js` fetches the user's blob plus each shared project they belong to, and `state` sees one combined list.
  A record from a shared project carries `shared: projectId`, and its mutations queue an upload to that row.
- Supabase Realtime on `shared_projects` rows the user belongs to keeps members current within a second.
- A new optional `assignee` (user id) on tasks; Today and Upcoming show only tasks assigned to the viewer or to
  nobody, with a filter atom `assigned: me` / `assigned: anyone`.

### UI

- Project ⋯ → **Share…**: a dialog with an email field, the member list (avatar initials, role, Remove), and Leave
  for members.
- Shared projects show a small two-person glyph in the sidebar.
- A task assigned to someone else shows their initials on the row. The details panel gains an **Assignee** row.
- Assist treats shared tasks like any other, except that deleting one always waits for approval (it affects other
  people) and its memory notes stay personal.

### Invitations

An invite is a row in `project_invites` (project, email, token). The invitee sees it under the gate after signing
in with that email, or at the top of Inbox if already signed in: **Join** or **Decline**. No email is sent in the
first version, so no mail provider is needed; the inviter tells them.

## Risks

- **This is the largest change in this folder.** It splits sync into personal and shared paths. The field-level
  merge must land first and be stable.
- The Mac app would need the same split before shared projects appear there. Until then, the Mac must leave shared
  rows alone, which it does by never fetching them.
- Todoist and Google Calendar mirrors should skip shared projects in the first version, to avoid two members both
  mirroring one task.

## Alternatives considered

| Option | Why not |
|---|---|
| Share the whole blob with another account | It shares everything, and two people's planning would collide. |
| Copy tasks to the other person (send, don't share) | No ongoing collaboration; edits drift apart at once. |
| Move every project to rows now | The right end state, but it means rewriting all of sync at once. Shared projects first, then the rest if it proves out. |
