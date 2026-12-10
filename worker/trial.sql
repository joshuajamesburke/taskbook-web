-- Trials (try before signing up): paste into Supabase → SQL Editor once.
--
-- Get started makes an anonymous account, so a visitor can plan their week before giving anything about
-- themselves. Most are saved (Google or an email added to the same account) or left. This deletes the left ones:
-- anonymous accounts with no session used for p_days days, with every row in public that points at them, whether
-- or not its foreign key cascades. A trial keeps no cloud copy of its tasks, so what goes is little: its Assist
-- allowance count, push subscription and reminders, and any Google grant it connected.
--
-- The Worker calls it once a day (deleteStaleTrials). Only the service role may run it.
--
-- Also needed, in Supabase → Authentication → Sign In / Providers: "Allow anonymous sign-ins" on (without it Get
-- started falls back to the sign-in screen), and "Allow manual linking" on (without it saving with Google signs in
-- to a new account instead of adding Google to the trial's, which still keeps the work but leaves the trial behind).

create or replace function public.delete_stale_trials(p_days int default 30)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  stale uuid[];
  ref record;
begin
  select coalesce(array_agg(u.id), '{}') into stale
    from auth.users u
   where u.is_anonymous
     and u.created_at < now() - make_interval(days => p_days)
     and not exists (
       select 1 from auth.sessions s
        where s.user_id = u.id
          and greatest(s.created_at, s.updated_at) > now() - make_interval(days => p_days));
  if cardinality(stale) = 0 then return 0; end if;

  -- every single-column foreign key in public that points at auth.users
  for ref in
    select c.conrelid::regclass as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'auth.users'::regclass
       and c.connamespace = 'public'::regnamespace
       and cardinality(c.conkey) = 1
  loop
    execute format('delete from %s where %I = any($1)', ref.tbl, ref.col) using stale;
  end loop;

  delete from auth.users where id = any(stale);
  return cardinality(stale);
end
$$;

revoke all on function public.delete_stale_trials(int) from public, anon, authenticated;
grant execute on function public.delete_stale_trials(int) to service_role;
