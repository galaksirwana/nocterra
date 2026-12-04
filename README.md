# NOCTERRA Digital

Production:
- Pages: https://nocterra.pages.dev/
- Worker API: https://nocterra-api.galaksirwana.workers.dev/
- Supabase project ref: `ksjsfxlmmvpnfuunzsrs`

Staging is isolated from production. See [STAGING.md](STAGING.md) before changing staging configuration or deployment workflows.

## Repository checks

- Worker syntax: `node --experimental-default-type=module --check worker.js`
- Reader/Worker contract tests: `node --experimental-default-type=module --test tests/reader-contract.test.mjs`

The `.github/workflows/nocterra.yml` workflow validates changes and only contains the staging Worker deployment path. It does not deploy the production Worker or Pages site, and it does not run database migrations.

## Supabase

See [supabase/migrations/README.md](supabase/migrations/README.md) for the production migration history, the intentionally preserved chapter appreciation feature, and the handling of bulk content imports.
