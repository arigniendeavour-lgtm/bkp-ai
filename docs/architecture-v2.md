# BKP AI Architecture v2.0

**Status:** Approved product and architecture direction  
**Repository:** `arigniendeavour-lgtm/bkp-ai`  
**Product positioning:** **Your Intelligence. Connected. Continuous.**

This document is the authoritative direction for new BKP AI product and engineering work. The master blueprint remains useful as historical and detailed design material; where it conflicts with this approved update, this document takes precedence. Preserve existing implementation and user changes while aligning future work.

## Product definition

BKP AI is a **Universal AI Intelligence Platform**, not another general-purpose chatbot. It connects multiple AI providers through a provider-independent intelligence layer and keeps BKP-owned memory, connected knowledge, continuity and decision history available across supported providers and sessions.

AI models are replaceable services. A user's BKP memory, projects, conversations and decisions must not depend on one provider. BKP owns the durable intelligence and data layer; providers supply model inference under their own supported access policies.

## Locked AI access strategy: hybrid

The product uses a hybrid architecture:

- Integrate multiple AI providers through secure backend APIs when supported and configured.
- Keep BKP memory, projects, routing, knowledge and decision infrastructure independent of providers.
- Support external AI integrations only where technically feasible and allowed by provider authentication and integration policies.
- Keep provider adapters behind a provider-independent normalized interface so providers can be added or replaced without losing BKP user data.
- Store provider credentials only in backend configuration or an approved secret store. Never put them in browser code, frontend build variables, logs or public catalog responses.
- Do not assume a consumer ChatGPT, Gemini or other subscription grants API access. Explain separate API access, credentials and billing where applicable; do not bypass provider policies.
- Keep mock adapters for local development and automated tests. Label their output as mock and never present them as real provider integrations.

The working tree implements the adapter boundary, deterministic mock provider, and optional server-side OpenAI and Anthropic adapters. Neither real adapter has had live credentials configured or a live request verified in this environment. A configured catalog entry or mock response is not evidence of a successful external provider connection.

## Five locked signature features

1. **Universal Continuity Engine** — carries relevant, user-authorized project and task context across sessions and supported providers, with source links and user correction.
2. **Living Knowledge Graph** — connects information, people, projects, concepts and relationships, retaining evidence, provenance and workspace access boundaries.
3. **Transparent Memory Ledger** — lets users inspect, trace, edit, confirm, reject, export and delete memories, including their sources and status.
4. **AI Council** — gets independent analyses from multiple eligible models and provides a consolidated response while preserving contributions, model identities, disagreements and failures.
5. **Decision Memory** — records decisions, reasoning, supporting context, owner, status, changes and eventual outcomes without treating discussion as approval.

These features are distinct product capabilities. Chat transcripts, continuity snapshots, memories, graph facts and approved decisions must not be collapsed into one opaque record type.

## Architecture and engineering direction

Retain the existing React/Vite PWA direction, Fastify/TypeScript API, npm workspaces, normalized shared contracts, server-side provider adapters and PostgreSQL with Drizzle. Keep the modular monolith until a measured technical need justifies another boundary. Use incremental additive migrations. Avoid unnecessary dependencies and infrastructure costs.

The request path is:

```text
React/Vite PWA
  -> authenticated Fastify API
    -> workspace/project authorization
    -> BKP intelligence services (memory, continuity, routing, decisions, council, graph)
    -> normalized provider adapter (server side)
    -> configured external provider, gateway, local runtime, or explicitly labeled mock
    -> PostgreSQL canonical BKP records
```

The browser talks only to BKP APIs. Provider/model IDs are metadata on BKP requests and responses; they do not own the user's project or conversation identity. All records and retrievals must be scoped to the authenticated user's authorized workspace. Changing a provider must not delete or strand BKP data.

### Logical database architecture

PostgreSQL remains the canonical store for BKP-owned records. Add only the tables needed for the next vertical slice, with reviewed additive migrations. The logical target is:

| Domain | Logical records | Purpose |
|---|---|---|
| Identity and access | users, sessions, workspaces, workspace memberships | Authentication and explicit tenant boundaries. |
| Projects and activity | projects, conversations, messages, attachments | Persistent project work and provider-neutral history. |
| Model access | provider connections, model catalog, routing policies, model requests, usage | Safe provider configuration, capability/availability, routing provenance and usage. Secrets remain outside public records. |
| Continuity and memory | continuity snapshots and sources; memory items, sources and ledger events | Carry selected context and expose user-controlled, provenance-aware memory. |
| Decisions | decisions, options, evidence, outcomes | Preserve decision history and links to context and later results. |
| Knowledge graph | entities, relations, evidence | Connect facts with provenance, validity and workspace scope. |
| AI Council | council sessions, participants, contributions, reviews, syntheses | Retain separate analyses and explain the consolidated result. |
| Files and audit (later) | file metadata, audit events | Govern attachments and material access/change history. |

This is a logical design, not a request to create all tables now. Use foreign keys and indexes appropriate to each implemented slice, enforce authorization in every API route, and test cross-user/workspace isolation. Define retention, export and deletion semantics as the affected features are built.

## End-to-end proof of concept

The POC demonstrates project intelligence, not just chat. A user must be able to:

- create a project and discuss it over multiple sessions;
- preserve important information and retrieve relevant context later;
- inspect and correct stored memories and their sources;
- record and retrieve decisions with reasoning and context;
- select between at least two **real** AI providers; and
- compare independent responses through AI Council.

Until two real integrations exist, the POC is not complete. Mock-backed tests and local development remain useful but must be labeled accurately. Provider selection must be based on authorized API integrations, not an assumption that consumer subscriptions include API access.

## Architecture v2.0 roadmap

The following is the product roadmap. Existing repository milestone labels are retained as historical implementation labels; they are not silently redefined to claim these product capabilities are complete.

| V2 milestone | Scope | Current repository relationship |
|---|---|---|
| 0. Preserve and verify foundation | Inspect working tree, auth, ownership, sessions, PostgreSQL/migrations, builds and tests before each slice. | Implemented locally; PostgreSQL checks are skipped when no isolated test URL is configured. |
| 1. Persistent project memory and continuity | Projects, memory capture/retrieval and cross-session relevant context. | Implemented as a user-controlled project slice with previewed cross-session context, handover export and lifecycle filtering. Semantic extraction and relevance ranking are not implemented. |
| 2. Transparent Memory Ledger | Inspectable, sourced, editable and user-controlled memory. | Implemented as a project-scoped ledger with provenance, lifecycle events, sensitivity, export and owner controls. |
| 3. Provider registry and intelligent routing | Central catalog, availability/capabilities, manual selection, explainable BKP Auto and graceful errors. | Implemented with mock, OpenAI and Anthropic adapters. Mock is simulated; vendor availability reflects configured keys, not validated live access. |
| 4. Decision Memory | Explicit decision capture, evidence, status changes and outcome history. | Implemented as a project-scoped user-authored workflow with explicit approval and supersession links. Event history does not snapshot every prior field value. |
| 5. Real multiple-provider integrations | At least two policy-compliant backend API adapters with secure credentials and focused tests. | PARTIAL: adapters and deterministic fake-stream tests exist; live credentials and live request verification are absent. |
| 6. AI Council | Independent provider runs, contribution inspection and transparent synthesis. | Implemented with consent, independent calls, participant identities, failures, timeouts and synthesis; tests use deterministic adapters. |
| 7. Living Knowledge Graph | Provenance-aware entities, relationships and user controls. | Implemented as a project-scoped graph with model-assisted extraction proposals, explicit source/provider consent, owner selection before persistence, confirmed-record retrieval through previewed provider context and handover export. Proposals remain transient until accepted; graph search and broader workspace sharing are not implemented. |
| 8. End-to-end POC testing | Validate the full project-intelligence workflow, isolation, provider switching and Council. | PARTIAL: deterministic API workflow/builds pass; live two-provider verification, PostgreSQL verification without a test URL, and browser E2E remain outstanding. |

The repository's historical `Milestone 1 — Foundation and first vertical slice` and `Milestone 2 — Authentication and conversation ownership` remain accurate descriptions of completed implementation work. They are not retroactively renamed as v2 milestones 1 or 2. The status table above reflects the current working tree and explicitly separates implemented deterministic behavior from live provider evidence.

## Engineering principles and development instructions

- Inspect `git status`, relevant files and current tests before editing. Do not reset, overwrite, stage or commit user changes without instruction.
- Preserve working authentication, session security, authorization, workspace ownership, conversation history and provider streaming.
- Build narrow frontend/backend vertical slices; do not start a broad rewrite or rebuild completed features.
- Keep credentials server side and use provider-supported auth. Never imply subscription access that the provider does not grant.
- Use additive database migrations; no destructive schema/data changes without an approved recovery plan.
- Maintain user/workspace isolation across reads, writes, retrieval, memory injection and provider dispatch.
- Keep adapters provider independent and normalize errors without leaking secrets or raw provider responses.
- Label mock functionality clearly. Do not count mock output as a real integration or POC acceptance.
- Add focused automated tests for new functionality. Run relevant tests and builds, and report exact results and skipped checks.
- Prefer existing dependencies and infrastructure. Introduce new costs or dependencies only when justified by the slice.
- Do not deploy, publish, merge, reset a branch or commit automatically.

## Next recommended implementation task

Review the current working tree and finish the v2 Milestone 3 registry/routing slice already underway: verify catalog availability, manual model selection, BKP Auto routing explanations, safe unavailable-provider handling and focused tests. Preserve the existing auth and ownership changes. After that, begin v2 Milestone 1 with an owned project and persistent memory/continuity vertical slice; do not mark the POC complete until real provider integrations and AI Council work.
