create or replace function public.nocterra_toggle_comment_like(p_comment_id text, p_user_id uuid)
returns setof public.reader_comments
language plpgsql
set search_path = public
as $function$
declare
  v_comment public.reader_comments%rowtype;
  v_likes jsonb;
  v_has_like boolean;
begin
  select * into v_comment from public.reader_comments where id = p_comment_id for update;
  if not found then raise exception 'comment_not_found'; end if;
  v_likes := case when jsonb_typeof(v_comment.likes) = 'array' then v_comment.likes else '[]'::jsonb end;
  select exists (select 1 from jsonb_array_elements_text(v_likes) item where item = p_user_id::text) into v_has_like;
  if v_has_like then
    select coalesce(jsonb_agg(to_jsonb(item)), '[]'::jsonb) into v_likes
    from jsonb_array_elements_text(v_likes) item where item <> p_user_id::text;
  else
    v_likes := v_likes || jsonb_build_array(p_user_id::text);
  end if;
  update public.reader_comments set likes = v_likes where id = p_comment_id returning * into v_comment;
  return next v_comment;
end;
$function$;

create or replace function public.nocterra_append_comment_reply(p_comment_id text, p_reply jsonb)
returns setof public.reader_comments
language plpgsql
set search_path = public
as $function$
declare v_comment public.reader_comments%rowtype;
begin
  if jsonb_typeof(p_reply) <> 'object' or nullif(p_reply->>'id', '') is null or nullif(p_reply->>'text', '') is null then
    raise exception 'invalid_reply';
  end if;
  select * into v_comment from public.reader_comments where id = p_comment_id for update;
  if not found then raise exception 'comment_not_found'; end if;
  update public.reader_comments
  set replies = (case when jsonb_typeof(replies) = 'array' then replies else '[]'::jsonb end) || jsonb_build_array(p_reply)
  where id = p_comment_id returning * into v_comment;
  return next v_comment;
end;
$function$;

create or replace function public.nocterra_mutate_comment_reply(
  p_comment_id text, p_reply_id text, p_user_id uuid, p_action text,
  p_text text default null, p_is_spoiler boolean default null
)
returns setof public.reader_comments
language plpgsql
set search_path = public
as $function$
declare
  v_comment public.reader_comments%rowtype;
  v_reply jsonb;
  v_next_replies jsonb := '[]'::jsonb;
  v_author_id text;
  v_found boolean := false;
  v_likes jsonb;
  v_has_like boolean;
begin
  if p_action not in ('like', 'edit', 'delete') then raise exception 'invalid_reply_action'; end if;
  if p_action = 'edit' and (p_text is null or length(btrim(p_text)) = 0 or length(p_text) > 2000) then raise exception 'invalid_reply_text'; end if;
  select * into v_comment from public.reader_comments where id = p_comment_id for update;
  if not found then raise exception 'comment_not_found'; end if;

  for v_reply in select value from jsonb_array_elements(
    case when jsonb_typeof(v_comment.replies) = 'array' then v_comment.replies else '[]'::jsonb end
  ) loop
    if v_reply->>'id' = p_reply_id then
      v_found := true;
      v_author_id := coalesce(v_reply->>'authorUserId', v_reply->>'author_user_id');
      if p_action <> 'like' and v_author_id is distinct from p_user_id::text then raise exception 'reply_owner_mismatch'; end if;

      if p_action = 'like' then
        v_likes := case when jsonb_typeof(v_reply->'likes') = 'array' then v_reply->'likes' else '[]'::jsonb end;
        select exists (select 1 from jsonb_array_elements_text(v_likes) item where item = p_user_id::text) into v_has_like;
        if v_has_like then
          select coalesce(jsonb_agg(to_jsonb(item)), '[]'::jsonb) into v_likes
          from jsonb_array_elements_text(v_likes) item where item <> p_user_id::text;
        else
          v_likes := v_likes || jsonb_build_array(p_user_id::text);
        end if;
        v_reply := jsonb_set(v_reply, '{likes}', v_likes, true);
        if v_reply ? 'author_user_id' and not (v_reply ? 'authorUserId') then
          v_reply := v_reply || jsonb_build_object('authorUserId', v_author_id);
        end if;
      elsif p_action = 'edit' then
        v_reply := jsonb_set(v_reply, '{text}', to_jsonb(btrim(p_text)), true);
        if p_is_spoiler is not null then v_reply := jsonb_set(v_reply, '{isSpoiler}', to_jsonb(p_is_spoiler), true); end if;
      end if;

      if p_action <> 'delete' then v_next_replies := v_next_replies || jsonb_build_array(v_reply); end if;
    else
      v_next_replies := v_next_replies || jsonb_build_array(v_reply);
    end if;
  end loop;

  if not v_found then raise exception 'reply_not_found'; end if;
  update public.reader_comments set replies = v_next_replies where id = p_comment_id returning * into v_comment;
  return next v_comment;
end;
$function$;

revoke all on function public.nocterra_toggle_comment_like(text, uuid) from public, anon, authenticated;
revoke all on function public.nocterra_append_comment_reply(text, jsonb) from public, anon, authenticated;
revoke all on function public.nocterra_mutate_comment_reply(text, text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.nocterra_toggle_comment_like(text, uuid) to service_role;
grant execute on function public.nocterra_append_comment_reply(text, jsonb) to service_role;
grant execute on function public.nocterra_mutate_comment_reply(text, text, uuid, text, text, boolean) to service_role;
