# NOCTERRA Digital

Production:
- Pages: https://nocterra.pages.dev/
- Worker API: https://nocterra-api.galaksirwana.workers.dev/
- Supabase project ref: `ksjsfxlmmvpnfuunzsrs`

Staging is isolated from production. See [STAGING.md](STAGING.md) before changing staging configuration or deployment workflows.

## Repository checks

- Worker syntax: `node --experimental-default-type=module --check worker.js`
- Reader/Worker contract tests: `node --experimental-default-type=module --test tests/reader-contract.test.mjs`

Validation and deployment are performed manually; this repository branch does not include a GitHub Actions workflow. The production Worker and Pages site are not deployed by this PR, and database migrations must not be replayed against production.

## Supabase

See [supabase/migrations/README.md](supabase/migrations/README.md) for the production migration history, the intentionally preserved chapter appreciation feature, and the handling of bulk content imports.
