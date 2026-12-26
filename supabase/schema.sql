-- Study Timer — Phase 1 Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Run this entire script once in Supabase Dashboard -> SQL Editor.

-- 1. Profiles (1-to-1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. User Settings (1 row per user)
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at_ms bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_own" on public.user_settings;
create policy "user_settings_own" on public.user_settings
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. Subjects & Extracurricular Activities
create table if not exists public.subjects (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  name text not null,
  color text not null,
  category text not null default 'study' check (category in ('study', 'extra')),
  default_book_title text,
  total_pages integer,
  activity_note text,
  archived boolean not null default false,
  exam_date bigint,
  mastery text check (mastery is null or mastery in ('novice', 'intermediate', 'mastered')),
  updated_at_ms bigint not null default 0,
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index if not exists idx_subjects_user_updated on public.subjects (user_id, updated_at_ms);

alter table public.subjects enable row level security;

drop policy if exists "subjects_own" on public.subjects;
create policy "subjects_own" on public.subjects
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Study & Extracurricular Sessions
create table if not exists public.study_sessions (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  subject_id text not null,
  start_ms bigint not null,
  end_ms bigint not null,
  mode text not null check (mode in ('stopwatch', 'pomodoro', 'countdown')),
  plan_id text,
  technique text,
  pre_question text,
  recall_note text,
  difficulty smallint check (difficulty is null or difficulty between 1 and 5),
  confidence smallint check (confidence is null or confidence between 1 and 5),
  book_title text,
  pages_read integer,
  golden_quote text,
  updated_at_ms bigint not null default 0,
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index if not exists idx_sessions_user_start on public.study_sessions (user_id, start_ms desc);
create index if not exists idx_sessions_user_updated on public.study_sessions (user_id, updated_at_ms);

alter table public.study_sessions enable row level security;

drop policy if exists "study_sessions_own" on public.study_sessions;
create policy "study_sessions_own" on public.study_sessions
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Pause Gaps (intervals between pause & resume)
create table if not exists public.pause_gaps (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  subject_id text,
  start_ms bigint not null,
  end_ms bigint not null,
  mode text not null check (mode in ('stopwatch', 'pomodoro', 'countdown')),
  updated_at_ms bigint not null default 0,
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index if not exists idx_pauses_user_start on public.pause_gaps (user_id, start_ms desc);

alter table public.pause_gaps enable row level security;

drop policy if exists "pause_gaps_own" on public.pause_gaps;
create policy "pause_gaps_own" on public.pause_gaps
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. Study Plans & Spaced Reviews
create table if not exists public.study_plans (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null,
  subject_id text not null,
  title text not null,
  start_ms bigint not null,
  end_ms bigint not null,
  status text not null check (status in ('pending', 'done', 'partial', 'missed', 'dropped')),
  kind text check (kind is null or kind in ('initial', 'review')),
  technique text,
  chunks jsonb,
  topic_key text,
  review_step integer,
  source_plan_id text,
  updated_at_ms bigint not null default 0,
  deleted_at timestamptz,
  primary key (user_id, id)
);

create index if not exists idx_plans_user_start on public.study_plans (user_id, start_ms desc);

alter table public.study_plans enable row level security;

drop policy if exists "study_plans_own" on public.study_plans;
create policy "study_plans_own" on public.study_plans
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 7. Active Timer State (used for cross-device resume & Phase 2 Realtime sync)
create table if not exists public.active_timers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state jsonb,
  device_id text,
  updated_at_ms bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.active_timers enable row level security;

drop policy if exists "active_timers_own" on public.active_timers;
create policy "active_timers_own" on public.active_timers
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
