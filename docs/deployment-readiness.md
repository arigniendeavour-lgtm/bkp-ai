# Deployment readiness and operations

This is a preparation guide, not a deployment approval. No hosting manifest, production credentials, production database, or production data is part of this repository. Run deployments only after the readiness gates below are resolved.

## Current release shape

- Runtime: Node.js 22 or newer, npm workspaces, Fastify API, Vite-built web client, PostgreSQL.
- Build: `npm ci` followed by `npm run build`. This type-checks the API and creates `apps/web/dist` for the web app.
- API start: `npm run start --workspace @bkp-ai/api`.
- Health probe: `GET /health` on the API.
- API database migrations: `npm run db:migrate` (uses `DATABASE_URL`). The API does not apply migrations at startup. Run migrations as a one-off release step against the intended database before starting code that needs the new schema.
- Web API location: the default client uses the same-origin `/api/v1` path. Route that path to the API through the deployment's TLS reverse proxy. `VITE_API_BASE_URL` is a public build-time URL setting, not a secret.

For an exact Cloudflare edge and hosting checklist, see [Cloudflare hosting prerequisites](cloudflare-hosting-checklist.md). The practical fit is static hosting for `apps/web/dist`, a conventional Node.js service for the Fastify API, and a separately managed PostgreSQL service. The current API has not been ported or tested as a Cloudflare Worker.

The API start script runs `tsx src/server.ts`; `tsx` is therefore a production dependency in `apps/api/package.json` and the lockfile. `npm ls tsx --workspace @bkp-ai/api --omit=dev` confirms it remains available when development dependencies are omitted. The current API build type-checks source rather than emitting a separate bundle, so production startup still requires the locked runtime dependency.

## Environment configuration

Set configuration in the API host's protected environment or managed secret store. Do not put provider/database secrets in the web build, `VITE_*` variables, source control, logs, or browser storage.

| Variable | Production requirement |
|---|---|
| `NODE_ENV` | `production`; enables Secure session cookies and production checks. |
| `HOST` | Bind only on the private container/network interface reachable by the trusted proxy. `0.0.0.0` is typical inside a private container; do not expose the API directly to the public network. |
| `PORT` | The API listener port; align the service and proxy health check. |
| `STORAGE_DRIVER` | `postgres`; production refuses memory storage. |
| `DATABASE_URL` | Environment-specific PostgreSQL URL using a dedicated least-privilege role and provider-required TLS settings. Never reuse the local Compose credentials. |
| `CORS_ORIGINS` | Comma-separated exact HTTPS origins for the browser app, with no path or trailing slash. Startup rejects missing, non-HTTPS, or non-exact values in production. |
| `APP_ORIGIN` | Exact public application origin used in email links. It must match one `CORS_ORIGINS` entry and use HTTPS in production. |
| `RESEND_API_KEY` | Optional server-only Resend API key. If configured, `EMAIL_FROM` is also required. |
| `EMAIL_FROM` | Verified sender address accepted by the configured Resend account. |
| `OPENAI_API_KEY` | Optional server-side secret. Presence only marks the adapter configured; it does not prove validity or entitlement. |
| `ANTHROPIC_API_KEY` | Optional server-side secret with the same handling as above. |
| `PROVIDER_REQUEST_TIMEOUT_MS` | Optional normal chat deadline; default `120000`, accepted range 1–300000 ms. Council has its own participant deadline. |
| `VITE_API_BASE_URL` | Optional public web build setting. Prefer same-origin `/api/v1` behind the proxy. Never place a credential here. |

The sample `.env.example` values are for local development only. Node does not load `.env` automatically. For a deployed service, use the platform's secret/config mechanism and inject variables into the API process only.

## Authentication and session configuration

The current product uses email/password registration and login with opaque, random 14-day sessions stored as token hashes in PostgreSQL. Passwords use Node.js scrypt. New accounts must verify email before login. Verification links expire after 24 hours; password reset links expire after one hour. Tokens are stored as SHA-256 hashes, are single use, and password reset invalidates every session for that account. Email is sent server-side through Resend; no account or key is included in this repository. Email flows return a clear unavailable error when `RESEND_API_KEY` and `EMAIL_FROM` are not configured. Set `APP_ORIGIN` to the exact public app origin also listed in `CORS_ORIGINS`.

There is no OAuth/OIDC integration or authentication callback URL to configure. Automated delivery tests use an injected mock sender. Live delivery is unverified until an operator configures a Resend account, verifies its sender domain/address, and successfully sends a controlled test email.

Production cookies are `HttpOnly`, `Secure`, and `SameSite=None`; the browser must use HTTPS. The API allows credentialed CORS only for configured exact origins, and write requests carrying an `Origin` must match that list. Keep the web app and API behind TLS, and do not wildcard `CORS_ORIGINS`. Account recovery and session revocation procedures need a product/operations decision before public launch.

## Release procedure

1. Build and test the exact source revision in CI. Retain the build output and dependency lockfile; do not inject provider keys into the web build.
2. Create an isolated deployment database and role using the hosting provider's protected database setup. Confirm TLS and backup retention settings.
3. Store API secrets in the host secret manager. Configure `NODE_ENV`, `HOST`, `PORT`, `STORAGE_DRIVER=postgres`, `DATABASE_URL`, and exact `CORS_ORIGINS`.
4. From the release artifact/environment, run `npm run db:migrate` once with the deployment `DATABASE_URL`. Review migration output and the `_bkp_ai_migrations` ledger. Never use `TEST_DATABASE_URL` or the test Compose database for release migrations.
5. Install locked production dependencies, start the API with `npm run start --workspace @bkp-ai/api`, and serve `apps/web/dist` from the web tier. Verify startup from the exact release image before deployment.
6. Check `/health`, registration/login/logout, cookie attributes in browser developer tools, owner isolation, project continuity, context preview, and provider catalog. Test with synthetic records and a non-production database.
7. If live provider checks are approved, make one small request to each configured provider and verify provider/model identity and reported usage. Catalog availability alone is not a successful connectivity check.
8. Watch sanitized API logs and host/database health during rollout. Keep a prior compatible artifact available for application rollback.

There is no automatic database rollback. Migrations are additive and recorded transactionally, but rolling back application code does not undo schema changes. Before rollout, take and verify a database backup and establish whether the prior application version is compatible with the added schema. Do not manually delete migration-ledger rows as a rollback method.

## Backup and recovery

Before accepting real user data, select a retention period, recovery point objective, recovery time objective, encryption/key ownership, access policy, and off-host destination. None is defined by this repository. Keep backups separate from the application host and restrict restore access to operators.

Example PostgreSQL dump flow (run from a secured operator environment; keep credentials out of command arguments and shell history):

```sh
umask 077
pg_dump --format=custom --no-owner --no-acl --no-password \
  --file="$BACKUP_FILE" \
  --host="$PGHOST" --port="${PGPORT:-5432}" \
  --username="$PGUSER" --dbname="$PGDATABASE"
pg_restore --list "$BACKUP_FILE" >/dev/null
```

Supply the connection fields, `BACKUP_FILE`, TLS settings, and a protected `PGPASSFILE` through the secured operator environment. The command deliberately avoids putting a password-bearing URL in process arguments. Encrypt the resulting file before copying it to the approved off-host backup location. A successful dump/list check is not a restore test. Periodically restore into a separate non-production database, verify the migration ledger and representative records, and record actual recovery time. Never test restore by overwriting production.

Repository-local restore smoke check (2026-12-25): an isolated synthetic fixture was dumped from the test-only PostgreSQL database and restored into a separate test-only database. The restored database contained all 10 migration ledger entries (0000–0009), one synthetic current continuity row, and two continuity snapshots. This verifies the local dump/restore path and representative continuity persistence only; it does not establish production backup retention, encryption, off-host custody, recovery objectives, or a managed-host restore drill.

## Logging, monitoring, and scaling limits

The API uses structured Fastify logs and sanitizes provider-facing failures before returning them; provider response bodies and credentials must remain out of logs. Monitor process restarts, health-check failures, request latency/error rates, provider timeouts/rate limits, database connection capacity, disk/backup status, and migration outcomes. Configure host log retention and access control outside this repository.

The current request rate limiter is process-local and defaults to 60 requests per minute. It is not a distributed limit across replicas, and proxy-aware client IP handling is not configured here. Before scaling behind a shared proxy or running multiple API replicas, configure trusted-proxy handling and a shared rate-limit store, or enforce equivalent controls at the gateway. Do not treat the process-local limit as an account-level quota.

## Readiness status

- **Prepared:** documented environment variables, migration command, health endpoint, same-origin proxy model, provider secret handling, and session cookie behavior.
- **Prepared, with release verification still required:** the locked API runtime dependency is production-scoped; hosting/domain/TLS and managed secrets are unselected; backup policy and managed-host restore drill are absent (the isolated local restore smoke check above is not an operational drill); OAuth callbacks are not applicable because OAuth is not implemented; distributed rate limiting and proxy trust need a deployment design; no browser production smoke test has run. Verify startup from the exact release image before deployment.
- **Not performed:** no deployment, production database connection, production migration, provider live request, or production data operation.
