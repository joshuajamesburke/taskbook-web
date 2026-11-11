-- Reminders by push: paste into Supabase → SQL Editor once.
--
-- push_subs: where to reach each device that turned reminders on (the address its browser's push service
-- gave it, and the two keys a message to it is encrypted with). reminders: the account's coming week of
-- notifications, replaced whole by the browser whenever the plan changes and deleted as each one is sent.
-- Only what a notification shows is here: a time, the task's name, one line.

create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);

create table if not exists public.reminders (
  user_id uuid not null references auth.users (id) on delete cascade,
  tag text not null,
  at timestamptz not null,
  title text not null,
  body text not null default '',
  task text,
  primary key (user_id, tag)
);
create index if not exists reminders_at on public.reminders (at);

-- RLS on with no policies: only the service role, through the Worker, can read or write either.
alter table public.push_subs enable row level security;
alter table public.reminders enable row level security;
