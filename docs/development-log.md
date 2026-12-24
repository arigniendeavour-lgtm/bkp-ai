# Development log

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
- Next milestone: add authentication, per-user ownership boundaries, and account-scoped conversation history before exposing the API beyond local development.
