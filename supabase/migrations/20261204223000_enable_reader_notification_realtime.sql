-- Keep Sanctuary Dispatches live for readers and administrators.
-- Chapters already use Supabase Realtime; notifications must be published too.
alter publication supabase_realtime add table public.reader_notifications;
