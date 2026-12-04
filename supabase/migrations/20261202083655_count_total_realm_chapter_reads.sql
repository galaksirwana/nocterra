create or replace function public.get_nocterra_realm_metrics(p_novel_id text)
returns table(
  rating_average numeric,
  rating_count bigint,
  reader_count bigint,
  appreciation_count bigint,
  chapter_count bigint
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with published_chapters as (
    select c.id, coalesce(c.appreciations, 0)::bigint as appreciations
    from public.chapters c
    where c.novel_id = p_novel_id
      and coalesce(c.is_draft, false) = false
  ),
  ratings as (
    select avg(r.rating)::numeric(4,2) as average, count(*)::bigint as total
    from public.realm_ratings r
    where r.novel_id = p_novel_id
  ),
  reads as (
    select count(*)::bigint as total
    from public.member_read_chapters h
    join published_chapters c on c.id = h.chapter_id
  ),
  chapter_totals as (
    select count(*)::bigint as total,
           coalesce(sum(appreciations), 0)::bigint as appreciations
    from published_chapters
  )
  select coalesce(ratings.average, 0)::numeric(4,2),
         ratings.total,
         reads.total,
         chapter_totals.appreciations,
         chapter_totals.total
  from ratings, reads, chapter_totals;
$function$;
