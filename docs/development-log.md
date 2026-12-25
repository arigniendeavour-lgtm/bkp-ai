# Development log

## Milestone 2 — Authentication and conversation ownership

### Implemented

- Added email/password registration and login with a 12-character minimum password and Node.js scrypt password hashes.
- Added opaque 14-day HttpOnly sessions. Cookies use SameSite=Lax in local HTTP development and SameSite=None plus Secure in production; PostgreSQL stores session token hashes, and logout revokes the stored session.
- Added a personal workspace per registered user and owner/workspace foreign keys on conversations.
- Required authentication for provider discovery and conversation APIs. Conversation lookup is scoped by owner; another account receives 404.
- Added sign-in/register and sign-out UI while retaining the existing provider catalog and mock streaming chat.
- Added migration `0001_auth_ownership.sql`. It preserves existing conversation rows by assigning them to a non-loginable legacy account/workspace.
- Added auth lifecycle, unauthenticated request, and cross-account isolation tests.

### Implementation decisions

- Reused the existing `ConversationStore`; both PostgreSQL and in-memory implementations now expose identity/session operations and owner-scoped conversation lookup.
- Used built-in Node.js `crypto.scrypt` to avoid introducing an auth package or external service.
- Store only a SHA-256 hash of each random session token. Cookies are Secure when `NODE_ENV=production`; local HTTP development omits Secure.
- Cross-origin browser use requires `CORS_ORIGINS` to list the web origin; browser fetches include credentials and the API allows credentials for configured origins.
- New users receive a personal workspace. Workspace membership/roles remain outside this slice; email verification and password recovery were added in the lifecycle completion below.
- Migration preserves unowned conversations under a non-loginable legacy user. They are inaccessible through normal app routes; no legacy-user recovery/login mechanism is provided.

### Email lifecycle completion

- Added a server-only Resend HTTP adapter configured with `RESEND_API_KEY`, `EMAIL_FROM`, and `APP_ORIGIN`. Partial or malformed configuration fails startup; absent configuration makes email-dependent endpoints return an explicit unavailable response.
- New accounts remain unverified until a single-use 24-hour verification token is consumed. Resend rotates the prior token and is rate limited.
- Added account-enumeration-resistant password reset requests, single-use one-hour tokens, scrypt password updates, and revocation of all existing sessions after reset.
- Token hashes only are persisted in additive migration `0010_email_auth_lifecycle.sql`. Automated tests use an injected mail sender. No live Resend credentials or delivery were available/attempted.

## Milestone 1 — Foundation and first vertical slice

**Branch:** `feat/milestone-1-foundation`

### Completed

- Added a Fastify TypeScript API, shared API contracts, generic provider adapter/registry, and a deterministic streaming mock provider.
- Connected the existing responsive chat layout to provider discovery, conversation creation, streamed replies, and history reload.
- Added PostgreSQL/Drizzle schema, tracked SQL migration, migration runner, and explicit volatile-memory development mode.
- Documented provider/model/gateway/local-inference boundaries and the adapter onboarding process.
- Added request validation, CORS allowlisting, security headers, rate limiting, sanitized errors, and API tests.

### Validation

- `npm run build` — passed (API TypeScript check and web production build).
- `npm test` — 5 passed; PostgreSQL integration test skipped unless `TEST_DATABASE_URL` is set.
- `TEST_DATABASE_URL=postgres://bkp_ai:bkp_ai@localhost:5432/bkp_ai npm test` — PostgreSQL-backed API/history test passed against the temporary local database.
- `DATABASE_URL=postgres://bkp_ai:bkp_ai@localhost:5432/bkp_ai npm run db:migrate` — applied the initial migration and verified it is idempotent.
- Live API and Vite-proxy smoke test — passed, including streamed mock output and PostgreSQL history reload.
- `npm audit --audit-level=moderate` — no vulnerabilities reported.

### Limitations and next work

- Only the mock provider is integrated; all external vendors, gateways, and local inference adapters remain future work.
- Authentication/account isolation, user memory, PWA support, and public deployment are not part of this milestone. The unauthenticated API is for local development only and must not be exposed publicly.
- Use PostgreSQL for durable history; the explicitly logged in-memory mode loses data when the API stops.
- At the time this milestone entry was written, the next implementation slice was authentication and per-user ownership. That work is now recorded above; use the Architecture v2.0 roadmap below for current sequencing.

## Architecture v2.0 strategy and roadmap reconciliation

The approved product direction and implementation roadmap are now authoritative in [docs/architecture-v2.md](architecture-v2.md). It positions BKP AI as a Universal AI Intelligence Platform — **Your Intelligence. Connected. Continuous.** — using a hybrid strategy: BKP-owned intelligence and memory plus provider-compliant, backend API integrations. The mock provider remains a development/test adapter and is not a real provider integration.

The milestone labels above are retained as historical repository implementation labels. In particular, the existing Milestone 1 foundation and Milestone 2 authentication/ownership work are not the same product scope as v2 Milestones 1 and 2. The v2 roadmap is separately numbered and reconciled in the architecture document. V2 Milestone 3 (Model Registry and Intelligent Routing) is already underway in the current working tree and must be preserved. It has mock-backed manual selection and BKP Auto routing; it does not satisfy the POC's requirement for two real providers.

The end-to-end POC remains incomplete until users can work in persistent projects, inspect and correct memory, capture decisions, select at least two real provider integrations, and compare model contributions through AI Council. The next task is to review and finish the existing v2 Milestone 3 slice, then implement the v2 Milestone 1 project memory and continuity slice. Preserve auth, session security, ownership, PostgreSQL and user changes throughout.
