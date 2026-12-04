# Pre-tracking SQL

These two scripts were present in the project archive and their resulting objects were verified in production, but they do not appear in `supabase_migrations.schema_migrations`. They are kept outside `supabase/migrations/` so `supabase db push` will not replay them automatically.

- `202611300001_chapter_release_schedules.sql`: chapter release schedule table, indexes, RLS, service-role grant, updated-at trigger.
- `202612010001_index_worker_api_alignment.sql`: complaint email column and reader announcement read-state table/indexes.

For a fresh environment, review the scripts and apply them before the tracked migrations. Do not run them against production; the objects already exist there.
