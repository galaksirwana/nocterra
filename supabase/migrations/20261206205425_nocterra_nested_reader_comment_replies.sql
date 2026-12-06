create or replace function public.nocterra_mutate_reader_comment(
  p_comment_id text,
  p_action text,
  p_actor_id uuid,
  p_reply jsonb default null,
  p_reply_id text default null,
  p_text text default null,
  p_is_spoiler boolean default null
) returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_comment public.reader_comments%rowtype;
  v_replies jsonb;
  v_likes jsonb;
  v_path text[];
  v_parent_path text[];
  v_index integer;
  v_reply jsonb;
  v_author_id text;
  v_parent jsonb;
begin
  if p_comment_id is null or p_action not in (
    'add_reply','add_nested_reply','toggle_comment_like','toggle_reply_like','edit_reply','delete_reply'
  ) then raise exception 'Invalid comment mutation'; end if;
  select * into v_comment from public.reader_comments where id = p_comment_id for update;
  if not found then return null; end if;
  v_replies := coalesce(v_comment.replies, '[]'::jsonb);
  v_likes := coalesce(v_comment.likes, '[]'::jsonb);
  if p_action = 'add_reply' then
    if p_reply is null or jsonb_typeof(p_reply) <> 'object' then raise exception 'Invalid reply payload'; end if;
    v_replies := v_replies || jsonb_build_array(p_reply);
  elsif p_action = 'toggle_comment_like' then
    if p_actor_id is null then raise exception 'Actor required'; end if;
    if v_likes @> jsonb_build_array(p_actor_id::text) then v_likes := v_likes - p_actor_id::text;
    else v_likes := v_likes || jsonb_build_array(p_actor_id::text); end if;
    update public.reader_comments set likes = v_likes where id = p_comment_id returning * into v_comment;
    return to_jsonb(v_comment);
  else
    if p_reply_id is null or p_actor_id is null then raise exception 'Reply and actor required'; end if;
    with recursive reply_nodes(elem, path) as (
      select item.elem, array[(item.ordinality - 1)::text]
      from jsonb_array_elements(v_replies) with ordinality as item(elem, ordinality)
      union all
      select child.elem, node.path || array['replies', (child.ordinality - 1)::text]
      from reply_nodes node
      cross join lateral jsonb_array_elements(coalesce(node.elem->'replies', '[]'::jsonb))
        with ordinality as child(elem, ordinality)
    )
    select node.path, node.elem into v_path, v_reply
    from reply_nodes node where node.elem->>'id' = p_reply_id limit 1;
    if v_path is null then return null; end if;
    if p_action = 'add_nested_reply' then
      if p_reply is null or jsonb_typeof(p_reply) <> 'object' then raise exception 'Invalid reply payload'; end if;
      v_reply := jsonb_set(v_reply, '{replies}',
        coalesce(v_reply->'replies', '[]'::jsonb) || jsonb_build_array(p_reply), true);
      v_replies := jsonb_set(v_replies, v_path, v_reply, false);
    else
      v_author_id := coalesce(v_reply->>'authorUserId', v_reply->>'author_user_id');
      if p_action in ('edit_reply','delete_reply') and v_author_id is distinct from p_actor_id::text then
        raise exception 'Reply owner mismatch';
      end if;
      if p_action = 'toggle_reply_like' then
        v_likes := coalesce(v_reply->'likes', '[]'::jsonb);
        if v_likes @> jsonb_build_array(p_actor_id::text) then v_likes := v_likes - p_actor_id::text;
        else v_likes := v_likes || jsonb_build_array(p_actor_id::text); end if;
        v_reply := jsonb_set(v_reply, '{likes}', v_likes, true);
        v_replies := jsonb_set(v_replies, v_path, v_reply, false);
      elsif p_action = 'edit_reply' then
        if p_text is not null then
          if length(btrim(p_text)) = 0 or length(p_text) > 2000 then raise exception 'Invalid reply text'; end if;
          v_reply := jsonb_set(v_reply, '{text}', to_jsonb(btrim(p_text)), true);
        end if;
        if p_is_spoiler is not null then v_reply := jsonb_set(v_reply, '{isSpoiler}', to_jsonb(p_is_spoiler), true); end if;
        v_replies := jsonb_set(v_replies, v_path, v_reply, false);
      elsif p_action = 'delete_reply' then
        v_parent_path := v_path[1:array_length(v_path, 1) - 1];
        v_index := v_path[array_length(v_path, 1)]::integer;
        if cardinality(v_parent_path) = 0 then
          v_likes := v_replies;
        else
          v_parent := v_replies #> v_parent_path;
          v_likes := coalesce(v_parent->'replies', '[]'::jsonb);
        end if;
        v_likes := (select coalesce(jsonb_agg(item.elem order by item.ordinality), '[]'::jsonb)
          from jsonb_array_elements(v_likes) with ordinality as item(elem, ordinality)
          where item.ordinality <> v_index + 1);
        if cardinality(v_parent_path) = 0 then v_replies := v_likes;
        else
          v_parent := jsonb_set(v_parent, '{replies}', v_likes, true);
          v_replies := jsonb_set(v_replies, v_parent_path, v_parent, false);
        end if;
      end if;
    end if;
  end if;
  update public.reader_comments set replies = v_replies where id = p_comment_id returning * into v_comment;
  return to_jsonb(v_comment);
end;
$function$;
revoke all on function public.nocterra_mutate_reader_comment(text,text,uuid,jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.nocterra_mutate_reader_comment(text,text,uuid,jsonb,text,text,boolean) to service_role;
