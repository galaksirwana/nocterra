-- Strengthen missing ownership/content references found during the Nocterra integrity audit.
ALTER TABLE public.guest_read_chapters
  ADD CONSTRAINT guest_read_chapters_chapter_id_fkey
  FOREIGN KEY (chapter_id) REFERENCES public.chapters(id) ON DELETE CASCADE;

ALTER TABLE public.realm_ratings
  ADD CONSTRAINT realm_ratings_auth_user_id_fkey
  FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.realm_reviews
  ADD CONSTRAINT realm_reviews_auth_user_id_fkey
  FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- The non-partial UNIQUE index already enforces uniqueness for every non-null archive_number.
DROP INDEX IF EXISTS public.novels_archive_number_unique_idx;
