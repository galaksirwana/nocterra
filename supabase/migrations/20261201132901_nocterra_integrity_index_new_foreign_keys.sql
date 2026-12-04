CREATE INDEX IF NOT EXISTS guest_read_chapters_chapter_id_idx
  ON public.guest_read_chapters (chapter_id);
CREATE INDEX IF NOT EXISTS realm_ratings_auth_user_id_idx
  ON public.realm_ratings (auth_user_id);
CREATE INDEX IF NOT EXISTS realm_reviews_auth_user_id_idx
  ON public.realm_reviews (auth_user_id);
