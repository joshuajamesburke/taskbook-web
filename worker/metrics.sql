-- Usage metrics: paste into Supabase → SQL Editor once.
--
-- One row per account per UTC day, under a code the Worker derives from the account id with a secret
-- (METRICS_SALT), so a row can't be matched to an account from the database alone. A day's counts add up;
-- its snapshot (which browser, what is connected, roughly how many tasks) keeps the latest value. There is
-- deliberately no timeline of events and nowhere to put text.

create table if not exists public.metrics_daily (
  pid text not null,
  day date not null,
  counts jsonb not null default '{}'::jsonb,
  snapshot jsonb not null default '{}'::jsonb,
  primary key (pid, day)
);

create index if not exists metrics_daily_day on public.metrics_daily (day);

-- RLS on with no policies: only the service role, through the Worker, can read or write it.
alter table public.metrics_daily enable row level security;

-- One atomic merge, so two tabs reporting at once both land. The privacy page promises 13 months at most,
-- and doing the expiry here means it happens without anyone having to remember it.
create or replace function public.bump_metrics(p_pid text, p_day date, p_counts jsonb, p_snapshot jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.metrics_daily as m (pid, day, counts, snapshot)
  values (p_pid, p_day, p_counts, p_snapshot)
  on conflict (pid, day) do update set
    counts = (
      select coalesce(jsonb_object_agg(k, total), '{}'::jsonb)
      from (
        select k, sum(v) as total
        from (
          select key as k, (value #>> '{}')::numeric as v from jsonb_each(m.counts)
          union all
          select key as k, (value #>> '{}')::numeric as v from jsonb_each(excluded.counts)
        ) both_sides
        group by k
      ) merged
    ),
    snapshot = m.snapshot || excluded.snapshot;

  delete from public.metrics_daily where day < (now() at time zone 'utc')::date - 400;
end;
$$;

revoke all on function public.bump_metrics(text, date, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.bump_metrics(text, date, jsonb, jsonb) to service_role;
