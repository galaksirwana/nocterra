-- NOCTERRA pre-release security hardening.
-- Trigger functions are invoked by PostgreSQL triggers, not by browser RPC calls.
REVOKE EXECUTE ON FUNCTION public.nocterra_increment_chapter_appreciations() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- Pin trigger function resolution to the intended schema.
ALTER FUNCTION public.nocterra_set_updated_at() SET search_path = public;
ALTER FUNCTION public.set_chapter_release_schedule_updated_at() SET search_path = public;

-- The primary key already provides the same unique index.
DROP INDEX IF EXISTS public.reader_announcement_reads_user_announcement_uidx;
