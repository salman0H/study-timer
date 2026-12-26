-- Study Timer — Phase 3 Multi-Table Realtime Activation
-- Run this once in Supabase Dashboard -> SQL Editor to mirror subjects, sessions,
-- pause gaps, plans, and settings live across all signed-in devices.

alter table public.active_timers replica identity full;
alter table public.subjects replica identity full;
alter table public.study_sessions replica identity full;
alter table public.pause_gaps replica identity full;
alter table public.study_plans replica identity full;
alter table public.user_settings replica identity full;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'active_timers',
    'subjects',
    'study_sessions',
    'pause_gaps',
    'study_plans',
    'user_settings'
  ] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
