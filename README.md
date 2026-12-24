# bkp-ai
Provider-independent multi-model AI platform with unified memory and intelligent routing.

## Milestone 1 local development

Requirements: Node.js 22+ and npm. The API can run without external AI credentials:

1. Install dependencies with `npm install`.
2. To use PostgreSQL, start it with `docker compose up -d postgres`, then set `DATABASE_URL=postgres://bkp_ai:bkp_ai@localhost:5432/bkp_ai` and run `npm run db:migrate`.
3. Start the API with `npm run dev --workspace @bkp-ai/api` and the web app with `npm run dev --workspace @bkp-ai/web`.
4. Open `http://localhost:5173`. The mock adapter streams a deterministic reply and requires no provider key.

If `DATABASE_URL` is unset, the API explicitly logs that it is using volatile in-memory storage. Set `STORAGE_DRIVER=postgres` to require PostgreSQL, or `STORAGE_DRIVER=memory` to choose demo storage. Production mode refuses in-memory storage. The Vite development server proxies `/api` and `/health` to port 3000.

The API currently has no user authentication or account isolation. Keep this milestone bound to local development; do not expose it to the public internet. Milestone 2 adds accounts and per-user authorization.

## Provider architecture

`packages/ai-core` defines the generic adapter and registry contracts, `packages/shared` contains normalized API/message types, and `packages/providers` registers the mock implementation. Provider/model/gateway/local-inference distinctions and the onboarding checklist are documented in [docs/provider-adapters.md](docs/provider-adapters.md). No external provider is integrated in Milestone 1.

## Development checks

- `npm test` runs API and provider-contract tests.
- `npm run build` type-checks the API and builds the web app.
- Add ordered SQL migration files under `apps/api/drizzle/`, separating statements with `--> statement-breakpoint`; `npm run db:migrate` applies each unapplied file transactionally and records it in PostgreSQL.
