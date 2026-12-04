-- Keep member reading progress derived from durable reading history.
-- This migration is safe to re-run and does not delete or rewrite history rows.

CREATE OR REPLACE FUNCTION public.nocterra_sync_member_read_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  affected_user_id uuid;
BEGIN
  affected_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;

  -- Serialize concurrent progress updates for the same member.
  PERFORM pg_advisory_xact_lock(hashtextextended(affected_user_id::text, 0));

  UPDATE public.members AS m
  SET
    read_count = progress.read_count,
    read_chapter_ids = progress.read_chapter_ids
  FROM (
    SELECT
      count(*)::integer AS read_count,
      coalesce(jsonb_agg(chapter_id ORDER BY read_at DESC), '[]'::jsonb) AS read_chapter_ids
    FROM public.member_read_chapters
    WHERE user_id = affected_user_id
  ) AS progress
  WHERE m.auth_user_id = affected_user_id;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

DROP TRIGGER IF EXISTS member_read_chapters_sync_count
ON public.member_read_chapters;

CREATE TRIGGER member_read_chapters_sync_count
AFTER INSERT OR DELETE ON public.member_read_chapters
FOR EACH ROW
EXECUTE FUNCTION public.nocterra_sync_member_read_count();

-- Reconcile existing summary columns with the durable history table.
UPDATE public.members AS m
SET
  read_count = progress.read_count,
  read_chapter_ids = progress.read_chapter_ids
FROM (
  SELECT
    member.auth_user_id,
    count(history.chapter_id)::integer AS read_count,
    coalesce(
      jsonb_agg(history.chapter_id ORDER BY history.read_at DESC)
        FILTER (WHERE history.chapter_id IS NOT NULL),
      '[]'::jsonb
    ) AS read_chapter_ids
  FROM public.members AS member
  LEFT JOIN public.member_read_chapters AS history
    ON history.user_id = member.auth_user_id
  GROUP BY member.auth_user_id
) AS progress
WHERE m.auth_user_id = progress.auth_user_id;
