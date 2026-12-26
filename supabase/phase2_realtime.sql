-- Study Timer — Phase 2 Supabase Realtime Activation
-- Run this once in Supabase Dashboard -> SQL Editor to enable live timer sync across devices.

alter table public.active_timers replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'active_timers'
  ) then
    alter publication supabase_realtime add table public.active_timers;
  end if;
end $$;
