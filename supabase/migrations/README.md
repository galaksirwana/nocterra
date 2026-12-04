# Supabase migration source of truth

The files in this directory are named with the exact versions recorded in the production project's `supabase_migrations.schema_migrations` table. They represent migrations already applied to production; restoring these files to Git does not require reapplying them.

- Production project: `ksjsfxlmmvpnfuunzsrs`
- Latest tracked migration: `20261204112548_nocterra_authoritative_member_read_progress`
- The authoritative read-progress migration synchronizes both `members.read_count` and `members.read_chapter_ids` from `member_read_chapters`.

## Intentionally excluded

The archive file `20261202195500_remove_chapter_appreciation_feature.sql` is intentionally not present here. The chapter appreciation feature must remain enabled. Production currently has `chapter_appreciations`, `chapters.appreciations`, and the after-insert trigger/function. Do not restore or apply that removal migration.

## Bulk chapter imports

The eight `import_batch_01.sql` through `import_batch_08.sql` files from the archive are content imports, not schema migrations. They are intentionally not stored in this auto-run directory. Production verification found 277 WordPress-import chapter IDs for `The Laws of the Hunt`, 278 unique chapter numbers from 381 through 658, and no gaps. Do not replay those batches against production.

## Pre-tracking SQL

Two schema scripts from the archive were already present in production but do not have entries in the migration history. Their source is retained under `supabase/manual_migrations/`; they are not automatically run by Supabase CLI. See that directory's README before rebuilding another environment.
