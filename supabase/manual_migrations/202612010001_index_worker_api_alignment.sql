-- Keep Worker and browser API contracts aligned for member announcement reads and contact reports.
-- This SQL was applied before Supabase migration tracking began.
-- It is retained for fresh-environment reconstruction, not auto-run by supabase db push.

alter table public.complaints
  add column if not exists email text;

create table if not exists public.reader_announcement_reads (
  user_id uuid not null,
  announcement_id text not null,
  novel_id text not null,
  read_at timestamptz not null default now()
);

create unique index if not exists reader_announcement_reads_user_announcement_uidx
  on public.reader_announcement_reads (user_id, announcement_id);

create index if not exists reader_announcement_reads_user_novel_idx
  on public.reader_announcement_reads (user_id, novel_id);

alter table public.reader_announcement_reads enable row level security;

-- The Cloudflare Worker accesses this table with the Supabase service role.
-- No direct browser policy is granted for this per-user read-state table.
