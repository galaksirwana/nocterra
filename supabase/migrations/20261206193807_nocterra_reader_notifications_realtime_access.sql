-- Allow the browser's Supabase Realtime client to receive only public
-- notifications and notifications addressed to the authenticated user.
grant select on table public.reader_notifications to anon, authenticated;

drop policy if exists "reader_notifications_visible_to_recipient" on public.reader_notifications;
create policy "reader_notifications_visible_to_recipient"
on public.reader_notifications
for select
to anon, authenticated
using (
  recipient_user_id is null
  or recipient_user_id = (select auth.uid())
);
