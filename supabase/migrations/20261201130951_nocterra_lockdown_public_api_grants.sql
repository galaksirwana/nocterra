-- NOCTERRA API-only database access model.
-- The browser uses Supabase Auth only; all public-table reads/writes go through the Worker service role.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;

-- Prevent future tables/sequences created by the migration owner from inheriting browser-role grants.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon, authenticated;

-- Trigger functions are invoked by their table triggers, not as client-callable RPC endpoints.
REVOKE EXECUTE ON FUNCTION public.nocterra_assign_archive_identity() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.nocterra_set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.set_chapter_release_schedule_updated_at() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.nocterra_assign_archive_identity() SET search_path = public;
