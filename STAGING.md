# Nocterra Staging

Staging is isolated from the production Supabase project and production Worker.

## Production
- Pages: `https://nocterra.pages.dev/`
- Worker: `https://nocterra-api.galaksirwana.workers.dev/`
- Legacy Pages origin `https://nocterra-digital.pages.dev/` is temporarily retained in the production Worker CORS allowlist during migration.

## Staging
- Supabase project: `Nocterra Staging`
- Project ref: `fyfqshhmhsprzmshqyyz`
- Supabase URL: `https://fyfqshhmhsprzmshqyyz.supabase.co`
- Expected Pages branch preview: `https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev`
- Staging Worker name: `nocterra-api-staging`
- Staging Worker URL: `https://nocterra-api-staging.nocterrars.workers.dev`

Pages preview hosts ending in `.nocterra-digital.pages.dev` select staging Supabase and the staging Worker. The production host `nocterra.pages.dev` uses production services.

## Manual validation and staging deployment

This repository does not use GitHub Actions for validation or deployment. Run checks locally from the repository root:

```sh
node --experimental-default-type=module --check worker.js
node --experimental-default-type=module --test tests/reader-contract.test.mjs
```

To deploy only the staging Worker, use the staging configuration:

```sh
npx wrangler deploy --config wrangler.staging.jsonc
```

The staging Worker credentials/secrets are managed in the Cloudflare Worker settings and must not be copied into Git, committed files, or production configuration. The command above targets `nocterra-api-staging`; do not substitute the production Wrangler configuration.

The optional integration smoke test is `scripts/staging-smoke.mjs`. It requires these local environment variables: `NOCTERRA_PREVIEW_URL`, `NOCTERRA_STAGING_WORKER_URL`, `NOCTERRA_STAGING_SUPABASE_URL`, and the public `NOCTERRA_STAGING_SUPABASE_KEY`. Do not place credentials in the repository.

## Staging Supabase state

- The staging database contains schema only; no member, novel, chapter, or other production rows have been copied.
- All 20 application tables have RLS enabled. Access remains service-role-only; no public table policies or anon/authenticated table grants were added.
- The `nocterra-media` Storage bucket is present and empty. It is public for image delivery, allows JPEG/PNG/WebP, and has a 2 MiB file-size limit. Uploads are performed by the staging Worker with its service-role credential; no browser upload policy is configured.
- Production Storage objects are not copied.

## Auth configuration

The staging Pages preview URL is already present in the **Noctera Staging** project's Auth redirect URL allowlist:

`https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev/**`

Production Auth settings remain separate and unchanged.
