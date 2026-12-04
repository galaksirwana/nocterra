create or replace function public.nocterra_admin_delete_comment_reply(p_comment_id text, p_reply_id text)
returns setof public.reader_comments
language plpgsql
set search_path = public
as $function$
declare
  v_comment public.reader_comments%rowtype;
  v_replies jsonb;
begin
  select * into v_comment from public.reader_comments where id = p_comment_id for update;
  if not found then raise exception 'comment_not_found'; end if;
  select coalesce(jsonb_agg(value), '[]'::jsonb) into v_replies
  from jsonb_array_elements(case when jsonb_typeof(v_comment.replies) = 'array' then v_comment.replies else '[]'::jsonb end) item(value)
  where value->>'id' <> p_reply_id;
  if jsonb_array_length(case when jsonb_typeof(v_comment.replies) = 'array' then v_comment.replies else '[]'::jsonb end) = jsonb_array_length(v_replies) then
    raise exception 'reply_not_found';
  end if;
  update public.reader_comments set replies = v_replies where id = p_comment_id returning * into v_comment;
  return next v_comment;
end;
$function$;
revoke all on function public.nocterra_admin_delete_comment_reply(text, text) from public, anon, authenticated;
grant execute on function public.nocterra_admin_delete_comment_reply(text, text) to service_role;
