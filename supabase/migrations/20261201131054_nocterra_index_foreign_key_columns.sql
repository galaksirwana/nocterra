-- Index foreign-key columns used by joins, deletes, and member-scoped lookups.
CREATE INDEX IF NOT EXISTS chapter_appreciations_chapter_id_idx ON public.chapter_appreciations (chapter_id);
CREATE INDEX IF NOT EXISTS chat_messages_author_user_id_idx ON public.chat_messages (author_user_id);
CREATE INDEX IF NOT EXISTS reader_announcement_reads_novel_id_idx ON public.reader_announcement_reads (novel_id);
CREATE INDEX IF NOT EXISTS reader_comments_author_user_id_idx ON public.reader_comments (author_user_id);
CREATE INDEX IF NOT EXISTS reader_comments_novel_id_idx ON public.reader_comments (novel_id);
CREATE INDEX IF NOT EXISTS reader_notification_reads_notification_id_idx ON public.reader_notification_reads (notification_id);
CREATE INDEX IF NOT EXISTS reader_notifications_chapter_id_idx ON public.reader_notifications (chapter_id);
CREATE INDEX IF NOT EXISTS reader_notifications_novel_id_idx ON public.reader_notifications (novel_id);
CREATE INDEX IF NOT EXISTS realm_ratings_member_id_idx ON public.realm_ratings (member_id);
CREATE INDEX IF NOT EXISTS realm_reviews_member_id_idx ON public.realm_reviews (member_id);
