alter table public.novel_release_schedules
  add column if not exists last_scheduled_at timestamptz;

create or replace function public.nocterra_claim_due_novel_release_schedules(p_now timestamptz default now())
returns table (
  novel_id text,
  weekdays smallint[],
  release_time time,
  timezone text
)
language sql
security definer
set search_path = public
as $$
  update public.novel_release_schedules as s
  set last_scheduled_at = p_now
  where s.is_active = true
    and s.timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')
    and extract(dow from (p_now at time zone s.timezone))::smallint = any(s.weekdays)
    and (p_now at time zone s.timezone)::time >= s.release_time
    and (
      s.last_scheduled_at is null
      or (s.last_scheduled_at at time zone s.timezone)::date
         < (p_now at time zone s.timezone)::date
    )
  returning s.novel_id, s.weekdays, s.release_time, s.timezone;
$$;

revoke all on function public.nocterra_claim_due_novel_release_schedules(timestamptz) from public, anon, authenticated;
grant execute on function public.nocterra_claim_due_novel_release_schedules(timestamptz) to service_role;
