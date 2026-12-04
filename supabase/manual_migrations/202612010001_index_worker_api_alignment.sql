-- Keep Worker and browser API contracts aligned for member announcement reads and contact reports.
-- This reconstruction includes the primary/foreign keys verified in production.
-- It is retained for fresh-environment reconstruction, not auto-run by supabase db push.

alter table public.complaints
  add column if not exists email text;

create table if not exists public.reader_announcement_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  announcement_id text not null,
  novel_id text not null references public.novels(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, announcement_id)
);

create index if not exists reader_announcement_reads_user_novel_idx
  on public.reader_announcement_reads (user_id, novel_id);

alter table public.reader_announcement_reads enable row level security;

-- The Cloudflare Worker accesses this table with the Supabase service role.
-- No direct browser policy is granted for this per-user read-state table.
