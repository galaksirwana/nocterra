-- NOCTERRA: server-side chapter auto-publishing queue
-- This SQL was applied before Supabase migration tracking began.
-- It is retained for fresh-environment reconstruction, not auto-run by supabase db push.
create table if not exists public.chapter_release_schedules (
  id uuid primary key default gen_random_uuid(),
  chapter_id text not null references public.chapters(id) on delete cascade,
  scheduled_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','processing','published','cancelled','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  started_at timestamptz,
  published_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chapter_release_schedules_due_idx on public.chapter_release_schedules(scheduled_at) where status='pending';
create unique index if not exists chapter_release_schedules_one_active_per_chapter_idx
  on public.chapter_release_schedules(chapter_id)
  where status in ('pending','processing');
alter table public.chapter_release_schedules enable row level security;
revoke all on table public.chapter_release_schedules from anon, authenticated;
grant all on table public.chapter_release_schedules to service_role;
create or replace function public.set_chapter_release_schedule_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at=now(); return new; end;
$$;
drop trigger if exists chapter_release_schedules_updated_at on public.chapter_release_schedules;
create trigger chapter_release_schedules_updated_at before update on public.chapter_release_schedules
for each row execute function public.set_chapter_release_schedule_updated_at();
