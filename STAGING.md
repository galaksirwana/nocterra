# Nocterra Staging

Staging is isolated from the production Supabase project and production Worker.

Production:
- Pages: `https://nocterra.pages.dev/`
- Worker: `https://nocterra-api.galaksirwana.workers.dev/`
- Legacy Pages origin `https://nocterra-digital.pages.dev/` is temporarily retained in the production Worker CORS allowlist during migration.

Staging:
- Supabase project: `Nocterra Staging`
- Project ref: `fyfqshhmhsprzmshqyyz`
- Supabase URL: `https://fyfqshhmhsprzmshqyyz.supabase.co`
- Expected Pages branch preview: `https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev`
- Staging Worker name: `nocterra-api-staging`
- Staging Worker URL: `https://nocterra-api-staging.nocterrars.workers.dev`

Pages preview hosts ending in `.nocterra-digital.pages.dev` select staging Supabase and the staging Worker. The production host `nocterra.pages.dev` uses production services.

## GitHub Actions pipeline

The single workflow is `.github/workflows/nocterra.yml`:

- Runs Worker syntax checks and Reader/Worker contract tests on pushes and pull requests.
- Deploys only the staging Worker when the staging branch and workflow conditions are met.
- Can be run manually through **Actions → Nocterra Pipeline → Run workflow**.
- Never deploys the production Worker or production Pages site.

Repository Actions secrets required by the staging deployment:

| Secret name | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token for the account that owns the Nocterra Workers. It needs **Account → Workers Scripts: Edit** and **Account → Account Settings: Read**. |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID shown on the Cloudflare account overview. |
| `STAGING_SUPABASE_SERVICE_ROLE_KEY` | Service-role/secret key from **Nocterra Staging** only. Never use the production key. |
| `STAGING_NOCTERRA_GUEST_SIGNING_SECRET` | Unique random value of at least 32 characters. Do not reuse the production signing secret. |

**No Cloudflare Zone or DNS permission is needed** for this `workers.dev` deployment.

The workflow uploads the two staging Worker secrets using `wrangler.staging.jsonc`, then deploys that same staging config. It does not deploy `nocterra-api`, modify production secrets, or run database migrations. Do not upgrade plans or enable paid services.

## Staging Supabase state

- The staging database contains schema only; no member, novel, chapter, or other production rows have been copied.
- All 20 application tables have RLS enabled. Access remains service-role-only; no public table policies or anon/authenticated table grants were added.
- The `nocterra-media` Storage bucket is present and empty. It is public for image delivery, allows JPEG/PNG/WebP, and has a 2 MiB file-size limit. Uploads are performed by the staging Worker with its service-role credential; no browser upload policy is configured.
- Production Storage objects are not copied.

## Auth configuration

The staging Pages preview URL is already present in the **Noct erra Staging** project's Auth redirect URL allowlist:

`https://redesign-nocterra-sanctuary.nocterra-digital.pages.dev/**`

Production Auth settings remain separate and unchanged.
