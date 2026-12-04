create or replace function public.nocterra_sync_member_read_count()
returns trigger
language plpgsql
set search_path = public
as $function$
declare
  affected_user_id uuid;
begin
  affected_user_id := case when tg_op = 'DELETE' then old.user_id else new.user_id end;

  update public.members m
  set read_count = (
    select count(*)::integer
    from public.member_read_chapters h
    where h.user_id = affected_user_id
  )
  where m.auth_user_id = affected_user_id;

  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

drop trigger if exists member_read_chapters_sync_count on public.member_read_chapters;

create trigger member_read_chapters_sync_count
after insert or delete on public.member_read_chapters
for each row execute function public.nocterra_sync_member_read_count();

revoke all on function public.nocterra_sync_member_read_count() from public, anon, authenticated;
