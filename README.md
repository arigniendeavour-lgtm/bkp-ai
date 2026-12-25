# bkp-ai
**BKP AI is a Universal AI Intelligence Platform.** Its product promise is **Your Intelligence. Connected. Continuous.** It connects supported AI providers through a BKP-owned, provider-independent intelligence layer for memory, projects, knowledge, continuity and decisions; it is not positioned as another general-purpose chatbot.

## Authoritative development direction

Follow [BKP AI Architecture v2.0](docs/architecture-v2.md) for the approved product strategy, hybrid provider access, signature features, logical data architecture, POC acceptance and roadmap. It supersedes conflicting strategic planning text in older documents. Preserve existing implementation labels and working-tree changes; do not treat mock output as a real provider integration.

The existing `Milestone 1 — Foundation` and `Milestone 2 — Authentication and conversation ownership` names in the development log describe historical repository work. The v2 roadmap is separately numbered and explicitly reconciled in the architecture document.

## Milestone 1 local development

Requirements: Node.js 22+ and npm. The API can run without external AI credentials:

1. Install dependencies with `npm install`.
2. To use PostgreSQL, start it with `docker compose up -d postgres`, then set `DATABASE_URL=postgres://bkp_ai:bkp_ai@localhost:5432/bkp_ai` and run `npm run db:migrate`.
3. Start the API with `npm run dev --workspace @bkp-ai/api` and the web app with `npm run dev --workspace @bkp-ai/web`.
4. Open `http://localhost:5173`. The mock adapter streams a deterministic reply and requires no provider key.

Copy `.env.example` to the gitignored `.env` for local configuration. Node does not load this file automatically: in the API terminal, export it with `set -a; . ./.env; set +a` before starting the API. If `DATABASE_URL` is unset, the API explicitly logs that it is using volatile in-memory storage. Set `STORAGE_DRIVER=postgres` to require PostgreSQL, or `STORAGE_DRIVER=memory` to choose demo storage. Production mode refuses in-memory storage and requires exact HTTPS `CORS_ORIGINS`. The Vite development server proxies `/api` and `/health` to port 3000.

The API now requires authentication for provider discovery and conversation operations. Use local development while the auth and ownership slice receives review; do not treat it as production-ready deployment authorization.

## Authentication and conversation ownership

Accounts can be registered from the web app or through `POST /api/v1/auth/register` with an email and a password of at least 12 characters. Passwords are stored as salted scrypt hashes. Successful login creates a 14-day opaque session; only its SHA-256 hash is stored in the session table. The browser receives the raw token in an HttpOnly cookie (SameSite=Lax in local development; SameSite=None and Secure in production for separately hosted web/API origins). `POST /api/v1/auth/logout` revokes the server-side session and clears the cookie.

New accounts must verify their email before login. Configure `APP_ORIGIN` to the exact public web origin also listed in `CORS_ORIGINS`, and configure `RESEND_API_KEY` plus a verified `EMAIL_FROM` address to enable verification and password recovery. Verification links expire in 24 hours; password reset links expire in one hour. Tokens are single-use, stored only as hashes, and password reset revokes all active sessions. If email is not configured, these flows return an explicit unavailable error; no delivery is claimed. Automated tests inject a mock sender.

Provider discovery and conversation APIs require a valid session. State-changing requests with a browser Origin header are restricted to `CORS_ORIGINS`; cross-origin browser requests also require that the web app origin is listed there. Each new user receives a personal workspace. Conversation reads and message writes include the authenticated user ID in their ownership lookup. Requests for another user's conversation return 404 to avoid disclosing whether that conversation exists. The mock provider and existing streaming contract are unchanged.

Run `npm run db:migrate` after setting `DATABASE_URL` to apply migration `0001_auth_ownership.sql`. Existing conversations are preserved and assigned to a non-loginable legacy account/workspace. They are not accessible through normal app routes; no legacy login or recovery route is implemented. The in-memory store implements the same account/session/ownership behaviour for local development and tests, but its accounts and sessions do not survive restarts.

## Provider configuration

`packages/ai-core` defines the generic adapter and registry contracts, `packages/shared` contains normalized API/message types, and `packages/providers` registers Mock, OpenAI, Anthropic, Gemini, Groq, Cloudflare Workers AI, and OpenRouter adapters. Provider/model/gateway/local-inference distinctions and safe credential setup are documented in [docs/provider-adapters.md](docs/provider-adapters.md). Real adapters remain unavailable until their server-side credentials are configured. Configuring a key marks an adapter configured; it does not prove that the key is valid or that a live request succeeds. Mock output is simulated and is not real provider access.

For local API access, enter provider keys only in the ignored API `.env` file or your process environment using the variables listed in `.env.example`; export `.env` in the API shell as shown above. Cloudflare Workers AI also needs `CLOUDFLARE_ACCOUNT_ID`. Obtain API credentials from the providers' official developer consoles; consumer subscriptions are not API credentials. Never add keys to `VITE_*` variables, source files, screenshots, issue reports or committed configuration. In deployment, use the host's server-side secret settings. See [provider adapter notes](docs/provider-adapters.md#local-provider-configuration).

## Isolated PostgreSQL integration tests

The `postgres-test` Compose service is defined with database `bkp_ai_test`, role `bkp_test`, loopback-only port `55432`, and a separate named volume. No test URL is configured by default. Before starting anything, inspect `docker ps -a --filter publish=55432` and existing test volumes; do not stop/remove unknown containers or reuse an unknown volume. To create a fresh isolated volume, choose a never-used unique Compose project name (example `bkp-ai-pgtest-20261225-a1`), then start only this service with `docker compose -p bkp-ai-pgtest-20261225-a1 --profile test up -d postgres-test`. If port 55432 is already occupied, stop here and identify it rather than stopping or changing an unknown service.

Before migration, verify the connected identity with `docker compose -p bkp-ai-pgtest-20261225-a1 --profile test exec postgres-test psql -U bkp_test -d bkp_ai_test -c 'select current_database(), current_user;'`. Set `TEST_DATABASE_URL=postgres://bkp_test:bkp_test_local_only@127.0.0.1:55432/bkp_ai_test`, then run `npm run db:migrate:test --workspace @bkp-ai/api`. This test-only command accepts only the loopback host, fixed test port, database and role above; it connects and verifies `current_database()` and `current_user` before applying missing migrations in order. Inspect the ledger with `docker compose -p bkp-ai-pgtest-20261225-a1 --profile test exec postgres-test psql -U bkp_test -d bkp_ai_test -c 'select name from _bkp_ai_migrations order by name;'`. Finally run `npm test` with the same `TEST_DATABASE_URL` in the environment. Do not set `DATABASE_URL` for this flow or point the test URL at production, a shared development DB, or valuable data.

The tests create uniquely named users and clean their rows afterward. Keep the isolated volume for inspection; do not add `docker compose down -v` to routine cleanup. The general `npm run db:migrate` command still uses `DATABASE_URL` and is not the test path.

## Development checks

- `npm test` runs API and provider-contract tests.
- `npm run build` type-checks the API and builds the web app.
- Add ordered SQL migration files under `apps/api/drizzle/`, separating statements with `--> statement-breakpoint`; `npm run db:migrate` applies each unapplied file transactionally and records it in PostgreSQL.
