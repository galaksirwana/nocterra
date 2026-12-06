create or replace function public.nocterra_mutate_reader_comment(
  p_comment_id text,
  p_action text,
  p_actor_id uuid,
  p_reply jsonb default null,
  p_reply_id text default null,
  p_text text default null,
  p_is_spoiler boolean default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_comment public.reader_comments%rowtype;
  v_replies jsonb;
  v_likes jsonb;
  v_index integer;
  v_reply jsonb;
  v_author_id text;
begin
  if p_comment_id is null or p_action not in (
    'add_reply','toggle_comment_like','toggle_reply_like','edit_reply','delete_reply'
  ) then
    raise exception 'Invalid comment mutation';
  end if;

  select * into v_comment
  from public.reader_comments
  where id = p_comment_id
  for update;

  if not found then
    return null;
  end if;

  v_replies := coalesce(v_comment.replies, '[]'::jsonb);
  v_likes := coalesce(v_comment.likes, '[]'::jsonb);

  if p_action = 'add_reply' then
    if p_reply is null or jsonb_typeof(p_reply) <> 'object' then
      raise exception 'Invalid reply payload';
    end if;
    update public.reader_comments
      set replies = v_replies || jsonb_build_array(p_reply)
      where id = p_comment_id
      returning * into v_comment;

  elsif p_action = 'toggle_comment_like' then
    if p_actor_id is null then raise exception 'Actor required'; end if;
    if v_likes @> jsonb_build_array(p_actor_id::text) then
      v_likes := v_likes - p_actor_id::text;
    else
      v_likes := v_likes || jsonb_build_array(p_actor_id::text);
    end if;
    update public.reader_comments
      set likes = v_likes
      where id = p_comment_id
      returning * into v_comment;

  else
    if p_reply_id is null or p_actor_id is null then
      raise exception 'Reply and actor required';
    end if;
    select ordinality::integer, elem
      into v_index, v_reply
      from jsonb_array_elements(v_replies) with ordinality as item(elem, ordinality)
      where elem->>'id' = p_reply_id
      limit 1;
    if v_index is null then return null; end if;

    v_author_id := coalesce(v_reply->>'authorUserId', v_reply->>'author_user_id');
    if p_action in ('edit_reply','delete_reply') and v_author_id is distinct from p_actor_id::text then
      raise exception 'Reply owner mismatch';
    end if;

    if p_action = 'toggle_reply_like' then
      v_likes := coalesce(v_reply->'likes', '[]'::jsonb);
      if v_likes @> jsonb_build_array(p_actor_id::text) then
        v_likes := v_likes - p_actor_id::text;
      else
        v_likes := v_likes || jsonb_build_array(p_actor_id::text);
      end if;
      v_reply := jsonb_set(v_reply, '{likes}', v_likes, true);
    elsif p_action = 'edit_reply' then
      if p_text is not null then
        if length(btrim(p_text)) = 0 or length(p_text) > 2000 then
          raise exception 'Invalid reply text';
        end if;
        v_reply := jsonb_set(v_reply, '{text}', to_jsonb(btrim(p_text)), true);
      end if;
      if p_is_spoiler is not null then
        v_reply := jsonb_set(v_reply, '{isSpoiler}', to_jsonb(p_is_spoiler), true);
      end if;
    elsif p_action = 'delete_reply' then
      v_replies := (select coalesce(jsonb_agg(elem order by ordinality), '[]'::jsonb)
        from jsonb_array_elements(v_replies) with ordinality as item(elem, ordinality)
        where ordinality <> v_index);
    end if;

    if p_action <> 'delete_reply' then
      v_replies := jsonb_set(v_replies, array[(v_index - 1)::text], v_reply, false);
    end if;
    update public.reader_comments
      set replies = v_replies
      where id = p_comment_id
      returning * into v_comment;
  end if;

  return to_jsonb(v_comment);
end;
$$;

revoke all on function public.nocterra_mutate_reader_comment(text,text,uuid,jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.nocterra_mutate_reader_comment(text,text,uuid,jsonb,text,text,boolean) to service_role;
