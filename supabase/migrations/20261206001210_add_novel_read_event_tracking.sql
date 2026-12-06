create table if not exists public.novel_read_events (
  id bigint generated always as identity primary key,
  novel_id text not null references public.novels(id) on delete cascade,
  chapter_id text references public.chapters(id) on delete set null,
  event_type text not null check (event_type in ('visit', 'read')),
  session_key text not null,
  user_id uuid,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists novel_read_events_novel_type_created_idx
  on public.novel_read_events (novel_id, event_type, created_at desc);
create index if not exists novel_read_events_user_novel_idx
  on public.novel_read_events (user_id, novel_id);

alter table public.novel_read_events enable row level security;
revoke all on public.novel_read_events from anon, authenticated;
grant all on public.novel_read_events to service_role;
