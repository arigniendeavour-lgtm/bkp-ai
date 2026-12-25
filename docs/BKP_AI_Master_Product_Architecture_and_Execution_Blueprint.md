# BKP AI — Master Product, Architecture & Execution Blueprint

**Document type:** Master project reference and implementation roadmap  
**Prepared:** 25 December 2026  
**Project:** BKP AI  
**Repository:** `arigniendeavour-lgtm/bkp-ai`  
**Current PR:** #1 — `feat/milestone-1-foundation` → `main`  
**Status:** Planning baseline; not a claim that all listed features are implemented.

---

## 0. Purpose of this document

This is the single consolidated reference for what BKP AI is intended to become, why we are building it, which features are in scope, how the system should be architected, how it will be developed, how quality and security will be checked, and what work comes next.

> **Authority update:** This blueprint records an earlier planning baseline. The approved product positioning, hybrid AI access strategy, v2 roadmap and current development instructions are in [BKP AI Architecture v2.0](architecture-v2.md), which takes precedence where this older blueprint conflicts. Keep this file for its detailed design material and historical decisions; do not use its former roadmap as the current implementation sequence.

Use this document to align product decisions, architecture, database design, Copilot implementation tasks and future reviews. Update it when an authorised product decision changes. Do not silently replace a locked decision with a different design.

### Source and scope note

This blueprint consolidates the BKP AI project discussions and records available in the current Project context, including the conversations/decisions about:

- AI service comparison and competitive positioning;
- building a custom AI assistant and integrating ChatGPT, Claude and other models;
- portable architecture and Cloudflare alternatives;
- Web App versus Android App and the decision to prioritise a PWA;
- creating the GitHub repository and using Codespaces/Copilot;
- the autonomy policy and low-intervention development workflow;
- the original product/engineering plan;
- the Universal Model Registry and Router specification;
- the Milestone 1 implementation, screenshots, approvals and final PR review.

The key retained project files were also inspected: `BKP-AI-Implementation-Plan.pdf`, `BKP_AI_Development_Autonomy_Policy.md`, `BKP_AI_Universal_Model_Registry_Router_Spec.md`, and `PR-1-Final-Review.pdf`.

This is a best-effort consolidation of the project material exposed in this session; it does not claim access to every message in any separate or unavailable chat thread. When a decision is not fully supported by the available project record, it is labelled **Proposed** or **To confirm**, not silently treated as locked.

---

# PART A — PRODUCT INTENT AND LOCKED DECISIONS

## 1. Product vision

BKP AI is a **provider-independent, personal and business AI workspace** that allows a user to work with multiple AI models while retaining one BKP-owned layer for conversations, project context, knowledge, memory, files and decisions.

The product should let a user:

1. Work with different AI providers from one consistent interface.
2. Change models without losing the project's conversation history or working context.
3. Maintain user-controlled long-term memory that is separate from raw chat history.
4. Connect information from conversations, files, projects, people, entities and decisions.
5. Ask multiple AI models to examine a problem through an AI Council workflow.
6. Understand which model answered, what context was used, what BKP remembers and why.
7. Use BKP AI on mobile and desktop through an installable Progressive Web App.
8. Keep the platform portable across hosting providers and compatible infrastructure.

**Positioning principle:** AI models are replaceable engines. The user's BKP workspace, knowledge, history, continuity and decisions are the durable product.

## 2. Target customers and product format

| Area | Decision | Meaning |
|---|---|---|
| Product positioning | Platform-personal | A durable AI workspace, not only a multi-model chat screen. |
| Target market | Both individuals and businesses | Personal and workspaces must both be supported. |
| Application format | PWA first | Mobile-first web app that can be installed; desktop browser remains supported. |
| Development priority | Frontend and backend together | Deliver working vertical slices rather than building one layer in isolation. |
| Infrastructure strategy | Portable/provider-independent | Avoid unnecessary dependency on one cloud or hosting provider. |
| Model selection | Hybrid | User-selected manual model and BKP Auto routing. |
| Development budget | Zero-cost first | Use free tiers, mocks and local development; paid tools only with explicit approval. |
| User involvement | Minimal | Coding agent handles routine implementation; user approves material risks and product decisions. |

## 3. Five locked BKP AI signature features

These five names and feature intents were explicitly selected as BKP AI signature features. They must shape the architecture and must not be dropped or renamed without an explicit product decision.

### 3.1 Universal Continuity Engine

**Purpose:** Keep work coherent when a user changes AI model, provider, session or project context.

Intended capabilities:
- Preserve the project objective, user instructions, constraints and relevant background.
- Track completed work, current state, pending tasks, unresolved questions and next actions.
- Create a compact, versioned continuity snapshot for a conversation, project or task.
- Transfer relevant context to a different model through BKP's normalised model interface.
- Include links/references to original messages, files, decisions and knowledge records.
- Respect context limits and avoid sending irrelevant history wholesale.
- Show the user what context is being handed over and allow correction.
- Keep model/provider IDs as metadata; BKP conversation/project identity remains canonical.

**Acceptance outcome:** A user can switch from one configured model to another and continue a long-running task without manually reconstructing the project history.

### 3.2 Living Knowledge Graph

**Purpose:** Connect useful information across workspaces, projects, conversations and documents.

Potential entity types:
- Person, organisation, workspace, project, document/file, topic/concept, fact, event, task and decision.

Potential relationship types:
- works-on, belongs-to, mentions, authored-by, relates-to, depends-on, supersedes, supports, contradicts, decided-in and sourced-from.

Required controls:
- Store provenance to original source messages/files and extraction timestamps.
- Distinguish user-confirmed facts from AI-extracted suggestions or uncertain inferences.
- Support corrections, merges, deletion and relationship changes.
- Track confidence and, where relevant, validity over time.
- Enforce workspace/user permissions before retrieval or display.
- Avoid silently turning every extracted statement into an unquestioned fact.

**Acceptance outcome:** A user can inspect how a person, project, document, topic and decision relate, and trace important facts to their source.

### 3.3 Transparent Memory Ledger

**Purpose:** Give users visible control over what BKP AI remembers.

Memory categories may include:
- User preferences and working style;
- stable profile/context details voluntarily supplied;
- project-specific facts and constraints;
- recurring goals and instructions;
- explicitly approved working preferences.

Each memory record should include:
- content and category;
- owner and workspace scope;
- source conversation/message/file where available;
- creation/update date;
- reason for saving;
- confidence or verification status where applicable;
- active, superseded, rejected or deleted state;
- whether the user confirmed it;
- controls to view, edit, disable, export or delete.

Principles:
- A chat transcript is not automatically long-term memory.
- Memory capture must be explainable and user-controlled; define opt-in behaviour before launch.
- Do not silently retain sensitive or ambiguous details as general memory.
- Do not send all stored memories to every provider automatically.
- Retrieve only relevant, authorised memories and disclose what context is sent to an external provider.
- Define retention, export and account-deletion behaviour.

**Acceptance outcome:** A user can answer “What does BKP remember about me or this project, where did it learn that, and how do I change it?”

### 3.4 AI Council

**Purpose:** Let multiple AI models independently contribute to a task and produce a transparent consolidated result.

Intended workflow:
1. User chooses Council mode and a task/question.
2. BKP checks which configured models are eligible, authorised and within the user's cost/usage policy.
3. Selected models receive a deliberately scoped prompt and relevant authorised context.
4. BKP captures each model's response separately.
5. Optional critique/cross-review stage compares claims, assumptions and disagreements.
6. A synthesis step produces a combined report while retaining each contribution.
7. User can inspect participants, model identities, individual responses, disagreements and usage.

Rules:
- No claim of true consensus merely because models agree.
- Make model/provider identities visible.
- Record partial failures and distinguish missing contributions from agreement.
- User must control whether content is sent to multiple external providers.
- Apply timeouts, per-session model limits and cost ceilings.
- Do not include private workspace information in a Council run unless authorised for that run.

**Acceptance outcome:** The user can compare distinct model contributions and inspect how the final synthesis was produced.

### 3.5 Decision Memory

**Purpose:** Retain important decisions with their reasons and later outcomes, instead of losing them inside long chats.

A decision record should support:
- decision statement;
- date and owner;
- workspace/project scope;
- problem/context;
- options considered;
- selected option;
- reasons and assumptions;
- evidence/source links;
- risks and expected consequences;
- status (proposed, approved, superseded, reversed, completed);
- expected review date;
- later outcome/actual result;
- links to relevant conversations, files and knowledge graph entities.

Rules:
- Do not infer that a discussion equals an approved decision.
- Allow the user to approve, edit, supersede or reverse a decision.
- Preserve history rather than silently overwriting a past decision.

**Acceptance outcome:** BKP can explain what was decided, why, by whom, what information supported it and whether the expected result occurred.

---

# PART B — PRODUCT FEATURES AND USER EXPERIENCE

## 4. Core application features

The following features make up the intended product. Their implementation will be incremental.

### 4.1 Unified AI workspace and chat
- One conversation interface across supported providers.
- New chat, conversation list, search, rename, archive and delete controls.
- Streaming responses and cancellation.
- Manual model selection and BKP Auto mode.
- Actual provider/model identity shown on each response.
- Conversation history stored by BKP rather than relying on a provider's chat history.
- Switch models within a conversation while preserving BKP context.
- Clear error states and preservation of unsent user drafts.

### 4.2 Provider and model ecosystem
Design for the following ecosystem, implementing and verifying adapters incrementally:
- OpenAI;
- Anthropic Claude;
- Google Gemini;
- DeepSeek;
- xAI Grok;
- Meta Llama through supported hosted/compatible endpoints;
- Mistral;
- Alibaba Qwen;
- Cohere;
- Perplexity;
- Microsoft AI models/services where a supported API is available;
- OpenRouter and other compatible gateways;
- Ollama and other feasible local inference runtimes;
- future compatible providers.

Important terminology:
- **Provider:** organisation/service that offers inference.
- **Model:** a specific model exposed by a provider.
- **Adapter:** BKP server-side translation layer for the provider API.
- **Gateway:** intermediary that may expose models from multiple providers.
- **Local runtime:** user-operated/self-hosted model endpoint.
- **Router:** BKP policy logic that chooses a model; it must not contain provider-specific HTTP/SDK code.

Do not represent a planned provider as connected. Only list models actually configured, enabled and available in that deployment.

### 4.3 Manual and automatic model routing
Manual mode:
- The user chooses a specific model.
- BKP uses that model only.
- No silent cross-provider fallback.
- If unavailable, show a clear error and preserve the draft.

BKP Auto:
- Select only a model that is configured, enabled, available and capability-compatible.
- Apply user/deployment allowlists, privacy requirements and budget limits.
- Initially use explainable deterministic rules and configured preferences.
- Route by explicit task intent/capability such as general chat, coding, reasoning, document or image input only when that capability is verified.
- Log the selected model and routing reason.
- Do not claim machine-learning optimisation until it exists and is measured.

Fallback:
- Configurable and disabled by default for manual selection.
- In Auto, use only authorised eligible alternatives when fallback is enabled.
- Do not retry non-retryable failures.
- Avoid duplicate generations after ambiguous timeouts.
- Show which model ultimately answered and whether fallback occurred.

### 4.4 Files and document intelligence
Planned capabilities:
- Upload and manage documents and attachments.
- Extract supported content and metadata.
- Summarise, compare, question-answer and analyse documents.
- Associate files with projects, conversations, knowledge entities and decisions.
- Preserve file provenance and access permissions.
- Use object storage behind a portable S3-compatible abstraction when file storage is implemented.
- Apply file type, size, malware/content validation and retention limits.

### 4.5 Personal and business workspaces
Personal workspace:
- private conversations, files, projects, preferences and memory.

Business workspace:
- organisation/team membership;
- roles and permissions;
- shared projects, documents and knowledge;
- controlled sharing and audit history;
- workspace-specific provider and usage policies.

The system must always scope records to the correct user/workspace. Business multi-tenancy is not considered complete until isolation and access-control tests pass.

### 4.6 Search and retrieval
- Search conversations, files, memory, decisions and knowledge entities.
- Start with a simple reliable search capability; introduce semantic/vector retrieval only when justified by measured requirements.
- Search results must obey user/workspace permissions and show source references.
- Avoid treating an embedding similarity score as proof that a fact is true.

### 4.7 User controls and data portability
- View, edit, export and delete memories.
- Export conversations, project context and user data in a documented portable format.
- Delete account/workspace data subject to a clear retention and backup policy.
- Explain which external provider receives a prompt or attachment.
- Provide controls for model/provider permissions and usage preferences.

### 4.8 Administration and commercial features (later stage)
- Admin view of users/workspaces, provider availability and system health.
- Usage metering and limits.
- Plans, subscription and billing integration.
- Optional business/team plans.
- Support and audit tooling.
- Abuse prevention, quotas and cost controls.

Billing is not a prerequisite for the first functional MVP. Validate the product and operating costs before committing to payment infrastructure.

---

# PART C — TECHNICAL ARCHITECTURE

## 5. Architectural approach

Use a **TypeScript modular monolith** for the initial product, not premature microservices.

Core deployable parts:
1. React/Vite PWA frontend;
2. Fastify Node.js API;
3. shared typed contracts and domain packages;
4. provider/model adapters and router;
5. PostgreSQL database;
6. object storage abstraction for uploaded files when required.

Keep boundaries modular so components can be separated later if usage justifies it. Avoid vendor-specific services in business logic where a portable alternative exists.

### 5.1 Logical architecture

```text
Mobile / Desktop Browser (React PWA)
        |
        | HTTPS / authenticated API / SSE
        v
BKP AI API (Fastify)
  - Authentication / sessions / authorization
  - Workspace and project access control
  - Conversation and file APIs
  - Universal Continuity Engine
  - Transparent Memory Ledger
  - Decision Memory
  - Living Knowledge Graph
  - AI Council orchestration
  - Usage / policy enforcement
        |
        +---- Domain services and shared contracts
        |
        +---- Intelligent Model Router
        |        |
        |        +-- Provider adapters (server side)
        |        +-- Gateway adapters
        |        +-- Local inference adapters
        |        +-- Mock/test adapter
        |
        +---- PostgreSQL (canonical BKP data)
        +---- S3-compatible object storage (files, when introduced)
        +---- Search/retrieval (initially database-backed)
```

### 5.2 Existing technology baseline

The original repository plan recorded:
- npm workspaces monorepo;
- React 19, Vite 6 and TypeScript 5 for the web application;
- Node.js 22+ target in the plan (Codespaces activity later showed Node.js 24.22.2; confirm the repository's `engines` and dependency compatibility before changing versions);
- Fastify API;
- Drizzle ORM and PostgreSQL;
- Vitest and API/build tests;
- PWA support planned through `vite-plugin-pwa` when ready.

Preserve the actual repository's compatible versions and current workspace configuration. Do not perform broad dependency upgrades just to match an illustrative plan.

### 5.3 Important boundaries
- The browser never calls paid provider APIs with secret keys directly.
- Provider SDKs stay inside server-side adapters.
- Shared contracts are provider-neutral.
- Conversation and project IDs are BKP-owned, not provider-owned.
- User/workspace ownership is enforced at every API boundary.
- Memory, knowledge graph and decision records are distinct concepts with explicit links.
- No provider-specific response schema should leak into the frontend or canonical message store.

---

## 6. Model registry and adapter architecture

### 6.1 Registry record
A model entry should include:
- stable BKP model ID;
- provider/connection ID;
- provider model identifier;
- display name;
- lifecycle state (active, preview, deprecated, unavailable);
- verified capabilities (text, image, audio, tool calling, structured output, streaming, etc.);
- context window only when verified;
- price metadata only when sourced and current, otherwise unknown;
- routing tags (fast, reasoning, coding, low-cost, etc.) only when justified;
- deployment/user enablement state;
- last verified availability and source of metadata.

Never fabricate price, context size or capability data. An explicit unknown value is acceptable.

### 6.2 Normalised adapter contract
Adapters should support, where available:
- provider identity and configuration validation;
- model listing/resolution;
- capability metadata;
- health/availability check;
- normalised generation;
- normalised streaming;
- normalised error and retryability mapping;
- token/usage/cost metadata returned by provider;
- cancellation and timeout handling.

### 6.3 Normalised request/response
The shared request should carry:
- conversation and message context;
- requested task/capability;
- chosen model ID or `auto`;
- permitted attachments;
- generation options supported by the common contract;
- cancellation and correlation IDs;
- privacy/consent policy and allowed context references.

Responses/stream events should carry:
- content deltas and final completion;
- provider/model identity;
- routing mode and reason;
- usage data when available;
- completion reason;
- normalised error/retryability state;
- correlation ID.

### 6.4 Provider rollout
Build and test the mock adapter first. Integrate real providers one at a time, using official APIs/SDKs where practical. Add gateways and local inference as separate adapter types. Verify each provider's current API, capabilities, data handling, quotas and costs before enabling it.

**Critical commercial/API distinction:** A consumer ChatGPT Plus or Claude Pro subscription must not be assumed to grant API access or API credits. BKP's direct provider integrations may require separate API credentials and billing. The application must explain this clearly and must not promise that external consumer subscription limits can be reused through BKP unless a provider-supported authentication/product arrangement explicitly permits it.

---

## 7. Data architecture and logical database design

PostgreSQL is the canonical store for BKP-owned application records. The following is the target logical data model; it is not an instruction to create every table immediately. Add tables through reviewed, additive migrations as features are implemented.

### 7.1 Identity and workspace
- `users` — account identity and profile.
- `sessions` — authenticated sessions.
- `accounts` / `verifications` — where required by the chosen authentication implementation.
- `workspaces` — personal or business workspace.
- `workspace_members` — user membership, role and status.
- `workspace_roles` or permission definitions — only if a simple fixed role model is insufficient.

### 7.2 Projects and conversation history
- `projects` — workspace-owned long-running work areas.
- `conversations` — workspace/user/project association, title and timestamps.
- `messages` — ordered user/assistant/system/tool messages, status, content and metadata.
- `message_attachments` — links between messages and uploaded files.
- `conversation_summaries` — optional compact summaries, clearly distinguished from user-approved memory.

Every message must be traceable to its conversation and workspace owner. Store provider/model ID, routing mode, fallback details and usage metadata on the relevant assistant response/request without coupling the content format to a provider.

### 7.3 Providers and usage
- `provider_connections` — configured provider/gateway/local endpoints; never return secrets to browser.
- `provider_models` — enabled model catalogue and verified metadata.
- `routing_policies` — manual/Auto preferences and permitted fallback rules.
- `model_requests` — request lifecycle and correlation metadata.
- `usage_records` — token counts when returned, estimates, timestamps, model/provider, user/workspace.
- `usage_limits` — optional plan/workspace/user ceilings.

Do not present an estimated cost as an actual invoice. Unknown pricing remains unknown.

### 7.4 Memory and continuity
- `memory_items` — user/workspace-approved long-term memory records.
- `memory_sources` — message/file/source provenance and evidence links.
- `memory_events` — created, edited, confirmed, rejected, superseded or deleted events.
- `continuity_snapshots` — versioned task/project context snapshots.
- `continuity_snapshot_sources` — links to source messages, files, decisions and knowledge nodes.

Memory must not be conflated with raw conversation history or continuity snapshots.

### 7.5 Knowledge graph and decisions
- `knowledge_entities` — people, organisations, projects, concepts, files, facts, events, tasks and other nodes.
- `knowledge_relations` — typed links between entities, with provenance and time validity.
- `knowledge_evidence` — sources supporting or qualifying an entity/relation.
- `decisions` — decision statement, context, selected option, reasoning, owner, status and dates.
- `decision_options` — alternatives considered.
- `decision_evidence` — supporting files/messages/knowledge sources.
- `decision_outcomes` — actual result, review and lessons.

### 7.6 AI Council
- `council_sessions` — user request, workspace, policy, status and overall synthesis.
- `council_participants` — selected provider/model and role.
- `council_contributions` — each model's individual answer and usage metadata.
- `council_reviews` — critique, comparison and disagreements.
- `council_syntheses` — final combined output and provenance.

### 7.7 Files, audit and SaaS (later)
- `files` — file metadata, storage reference, owner/workspace, scan status and retention.
- `audit_events` — material security, access, memory, decision and administrative events.
- `plans`, `subscriptions`, `billing_customers`, `invoices` and `payment_events` — only when a commercial billing decision is made.

### 7.8 Data design rules
- Include `workspace_id` and/or `user_id` ownership on records as appropriate.
- Use foreign keys, appropriate indexes and documented deletion behaviour.
- Use transactional updates for message persistence, decision state changes and other multi-record operations.
- Use parameterised database queries.
- Preserve source/provenance metadata for memory and knowledge graph data.
- Use additive migrations; avoid destructive changes without explicit approval and backup/rollback plan.
- Review whether soft deletion is needed for audit/undo requirements; do not retain deleted personal data indefinitely without a defined policy.
- Enforce tenant access in the API and test it. Database row-level security may be considered as defence in depth, not as a substitute for correct application authorization.

---

## 8. API surface — logical target

Adapt the route names to the existing Milestone 1 API; do not create duplicate endpoints or break working clients unnecessarily.

Potential API groups:
- `/api/auth/*` — authentication and sessions.
- `/api/v1/workspaces/*` — workspace and membership operations.
- `/api/v1/projects/*` — project management.
- `/api/v1/providers` and `/api/v1/models` — safe provider/model catalogue.
- `/api/v1/routing/preview` — explain eligible models and routing selection without generating.
- `/api/v1/conversations/*` — owned conversation CRUD and paginated history.
- `/api/v1/conversations/:id/messages` — validated message creation and SSE response.
- `/api/v1/memories/*` — list/create/edit/delete/confirm memory.
- `/api/v1/continuity/*` — create/read/update a continuity snapshot and handoff context.
- `/api/v1/knowledge/*` — search entities and inspect/update permitted graph records.
- `/api/v1/decisions/*` — capture, review and update decisions/outcomes.
- `/api/v1/council/*` — create Council run, inspect contributions and retrieve synthesis.
- `/api/v1/files/*` — upload, list, access and delete allowed files.
- `/api/v1/usage/*` — user-visible usage summary and quota state.
- `/health` — safe liveness/readiness checks.

Every route must authenticate and authorise the requested user/workspace scope before reading or mutating data once multi-user functionality is enabled.

---

# PART D — SECURITY, PRIVACY AND TRUST

## 9. Security baseline

Security is foundational; it cannot be postponed until after a public release.

Required before public or multi-user use:
- Registration/login and secure session handling.
- Secure, HttpOnly, SameSite cookies (or a reviewed equivalent).
- HTTPS and trusted-origin configuration.
- CSRF protections for state-changing cookie-authenticated requests.
- Per-user/workspace ownership checks on every conversation, message, memory, file, project, graph and decision endpoint.
- Tests proving one user cannot read, modify, list, stream or delete another user's data (IDOR/tenant isolation tests).
- Rate limits, input validation, request/body limits and provider timeouts.
- Secure cancellation and streaming handling.
- Restrictive CORS and security headers.
- Sanitised errors and safe logging; never log raw secrets.
- Server-side secret storage; no API keys in frontend bundles or `VITE_*` variables.
- Secret rotation and environment separation.
- Database backup and restore procedure before production data is accepted.

Additional controls:
- Tell users when prompts/files are sent to an external AI provider.
- Obtain explicit consent for multi-provider AI Council dispatch.
- Apply data minimisation and relevant-memory selection.
- Define retention/export/deletion policies.
- Record material administrative and security activity.
- Do not expose the unauthenticated Milestone 1 API publicly.

## 10. Credential and configuration policy

- Do not hardcode new passwords or secrets in repository files.
- Preserve existing credentials/configuration unless a reviewed security task explicitly changes them.
- Use `.env.example` for names/placeholders only; real secrets belong in an authorised secret store or local untracked `.env` file.
- Do not repeat previously denied credential changes in a different patch or command.
- Database credential or production-secret changes require explicit approval.
- Never use production credentials for tests.
- Do not create a new test credential if project policy or user approval does not authorise it; report a skipped test instead.

## 11. Memory and AI privacy controls

- Memory is BKP-owned, user-visible and user-controllable.
- Users can see sources and control whether memory is included in an AI request.
- Provider-specific retention and data processing must be checked before enabling a provider.
- AI Council is more privacy-sensitive than a single-model request because information may be sent to several providers.
- Do not use private data across personal/business workspace boundaries.
- Do not infer or store sensitive traits as general-purpose memory without a clear, lawful and explicitly authorised product basis.

---

# PART E — MOBILE EXPERIENCE, HOSTING AND PORTABILITY

## 12. PWA and interface strategy

PWA is the first application format, not a native Android application as the initial deliverable.

Required experience:
- mobile-first responsive layout;
- installability on supported browsers/devices;
- accessible controls and readable mobile conversation view;
- desktop responsive support;
- reliable streaming UX and cancellation;
- navigation between chat, projects, memory, knowledge, decisions, files and settings;
- loading, error, empty and offline states;
- keyboard and screen-reader usability checks.

Offline behaviour:
- Cache only the app shell/static assets where safe.
- Do not cache authenticated API responses or private conversations in the service worker by default.
- Explain that AI generation, sync and provider access need connectivity.
- Add offline drafts only with an explicit local-storage and privacy design.

## 13. Portable deployment architecture

Separate these deployment concerns:
1. **Frontend hosting:** static Vite build/CDN.
2. **Backend hosting:** standard Node.js/Fastify service or container.
3. **Database hosting:** standard PostgreSQL.
4. **File storage:** S3-compatible object storage when introduced.
5. **Domain/TLS:** independent DNS and HTTPS configuration.
6. **Secrets:** environment/managed secret service.

Portability requirements:
- Docker-compatible API deployment.
- Standard PostgreSQL, avoiding proprietary database features unless justified.
- S3-compatible storage abstraction for files.
- No dependency on Cloudflare-specific worker APIs in core business logic.
- Environment-driven configuration.
- Documented migration, backup and restore procedures.
- Health checks, logs and basic observability.
- Ability to move frontend, API, database and storage independently.

Potential hosting categories include static hosts/CDNs, general Node/container hosts and managed PostgreSQL providers. Cloudflare may be used where suitable, but must remain replaceable. Verify current free-tier terms and technical limits when selecting a host; do not assume any provider will remain free.

---

# PART F — ZERO-COST-FIRST DEVELOPMENT AND OPERATING MODEL

## 14. Cost policy

The development objective is to build as much as reasonably possible without spending money.

Rules:
- Prefer free tiers, open-source tools, local development and mock providers.
- No paid upgrade or subscription without explicit approval.
- No automatic overage or paid usage enabled without approval.
- Treat approximately ₹1,000/month as a possible emergency ceiling only if the user explicitly authorises a specific necessary expense; the target remains ₹0.
- Track provider inference spend separately from hosting/development spend.
- Use simulated/mock AI responses for most tests; real API calls only for targeted integration checks with an authorised key and budget.
- Avoid paying for production hosting before the product is ready for deployment.
- Re-check free-tier quotas and reset dates in the relevant provider account; do not rely on stale quota assumptions.

## 15. How to build without consuming model API credits

Most product architecture and feature logic can be developed with a mock provider:
- registry and model catalogue;
- manual routing and Auto selection rules;
- conversation storage;
- continuity snapshots;
- memory capture, review and CRUD;
- knowledge graph operations;
- decision records and outcomes;
- AI Council orchestration using deterministic test fixtures;
- file metadata, upload validation and document pipeline contracts;
- usage controls and UI states.

Use live provider requests only to verify each adapter's real authentication, streaming, error mapping and usage metadata. Keep them separate from routine automated tests.

## 16. AI development roles and coordination

**User / product owner**
- Sets business priorities and approves meaningful trade-offs.
- Approves destructive database operations, major credential/security/infrastructure changes, production deployment, paid spending and merges.
- Tests the mobile experience and reports usability issues.

**ChatGPT in this workflow**
- Consolidates project decisions and product requirements.
- Prepares architecture, data/API designs, implementation specifications and acceptance criteria.
- Reviews code diffs, test results, PR reports and architecture decisions when the user shares them.
- Does not have continuous live access to watch Copilot sessions or independently edit the private GitHub repository in this conversation.

**GitHub Copilot coding agent**
- Implements bounded tasks in feature branches.
- Inspects existing code before changes.
- Makes routine in-place edits, runs tests/builds and prepares PRs.
- Reports exact files, commands and verified outcomes.
- Does not merge to `main` without approval.

Coordination rules:
- One coding agent owns a given branch/workstream at a time.
- Do not start a second agent editing the same files/branch.
- Prepare future specifications in parallel, but sequence code changes when dependencies are unclear.
- Keep PRs small and reviewable; no giant “build the entire platform” task.
- Never use line count or file count as proof of completion.

---

# PART G — IMPLEMENTATION ROADMAP

## 17. Current repository and Milestone 1 status

### 17.1 Repository context

Repository: `https://github.com/arigniendeavour-lgtm/bkp-ai`  
Initial development was performed through GitHub/Codespaces with Copilot.

Reported structure includes npm workspaces for the web app, API and shared packages such as AI core, providers and shared contracts. Preserve the existing workspace structure; inspect the live repository before any next implementation task.

### 17.2 Milestone 1 — chat/backend foundation

The PR #1 review describes the implemented foundation as:
- Fastify API;
- PostgreSQL schema/migration and store;
- shared typed contracts;
- provider registry abstractions and mock adapter;
- React chat integration with API discovery;
- mock streaming responses;
- persisted/reloaded conversation history when PostgreSQL is configured;
- request validation, CORS allowlisting, security headers, rate limiting and sanitised errors;
- provider/gateway/local/mock adapter distinctions.

Only the mock provider is actually integrated. OpenAI, Anthropic, Gemini, other cloud providers, gateways and Ollama remain future integrations.

### 17.3 PR #1 final review status

The retained final review PDF states:
- PR #1: `feat/milestone-1-foundation` → `main`;
- reviewed code commits include `b99d132` and `0cb85d9`;
- report was later pushed as commit `618ce4f`, containing only `PR-1-Final-Review.pdf` according to the Copilot session report;
- PR #1 remained open and unmerged;
- TypeScript/API and Vite production build passed;
- `npm test` reported 5 passing tests; PostgreSQL integration test was skipped in the final review because no authorised `TEST_DATABASE_URL` was available;
- `npm audit --audit-level=moderate` reported zero vulnerabilities;
- `git diff --check` passed;
- secret-pattern scan found no recognisable provider/API credentials in staged source.

The final review's **conditional local-only readiness** is not approval for public or multi-user deployment.

### 17.4 Known Milestone 1 limitations and unresolved checks

1. No authentication/session system yet.
2. Conversation/message endpoints are not owner-scoped. Anyone who knows a conversation UUID could read or alter it in the reviewed implementation.
3. Server default was changed to loopback (`127.0.0.1`) in commit `0cb85d9`; do not change it to public binding before authentication and ownership protections exist.
4. Live PostgreSQL migration/integration validation was not verified in the final review due the lack of an authorised test database. Earlier Copilot progress messages described a temporary database test; the final PDF still records this check as unverified/skipped. Reconcile only with an authorised test database; do not create or alter credentials to force the test.
5. Fixed local development database credentials are not suitable for network-accessible/shared deployment. Preserve existing values until an approved configuration task; never expose that database.
6. No real AI provider integrations.
7. No persistent user memory, PWA support, multi-user accounts or SaaS usage controls.
8. Not deployment-ready.

### 17.5 Working tree warning

Copilot reported that the Codespaces worktree still contained uncommitted changes to `.env.example`, `README.md` and `docker-compose.yml`, plus an untracked implementation-plan PDF, and that these were left untouched/excluded from the PDF report commit.

Before further implementation or a merge, inspect the actual PR diff and the Codespaces working tree separately. Do not assume those local changes are part of PR #1. Do not discard, reset, stage or commit them without inspection and explicit decision.

### 17.6 Merge gate

PR #1 may be considered for merge only as a **local-development Milestone 1 foundation**, if the human reviewer accepts the documented limitations and the actual diff is acceptable. It must not be exposed publicly or used by multiple users until authentication and per-user/workspace authorisation are implemented and tested.

The user has not confirmed a merge in the available project record. Treat PR #1 as open/unmerged until GitHub visibly confirms otherwise.

## 18. Revised milestone sequence

The original engineering plan estimated 15–21 engineering days for a basic MVP with one engineer. That estimate covered a smaller scope and did not include the five signature features in full. It is not a reliable estimate for the complete BKP AI platform.

The following is the revised sequence. Build frontend and backend together within each vertical slice.

### Phase 0 — PR #1 review and repository stabilisation
**Goal:** Preserve a trustworthy base.

Tasks:
- Review the complete PR diff, branch commits and checks.
- Confirm the PDF report is present on the branch.
- Inspect uncommitted Codespaces changes separately.
- Confirm current branch, remote tip and clean/dirty worktree state.
- Decide whether to merge PR #1 as local-only foundation.
- Record the known authentication and PostgreSQL validation limitations.

Exit criteria:
- No unexplained file deletions or unrelated changes.
- Existing workspace configuration preserved.
- Build/tests and known skipped checks recorded.
- PR state and merge decision documented.

### Phase 1 — Authentication, sessions and tenant ownership
**Priority:** Required before public/multi-user access.

Tasks:
- Implement registration/login/logout/session lifecycle.
- Add secure session storage/cookies and trusted-origin/CSRF protections.
- Add user and workspace ownership to conversation operations.
- Enforce ownership on every read/write/stream endpoint.
- Add personal workspace baseline and basic workspace membership model.
- Add UI sign-in/account/logout flows.
- Test cross-account access and session expiry.

Exit criteria:
- Two test accounts cannot see or modify each other's conversations/files/memories.
- All relevant API routes enforce authentication and scope.
- Secure session and authorisation tests pass.
- No unauthenticated public API exposure.

### Phase 2 — Universal Model Registry and Intelligent Router

Tasks:
- Inspect/reuse existing provider registry and shared contracts.
- Complete provider/model metadata and capability validation.
- Manual model selection.
- Deterministic BKP Auto routing.
- Explainable routing preview and reason codes.
- Opt-in/configurable fallback for Auto only.
- Usage metadata and initial limits.
- First real provider adapter(s), selected based on available authorised credentials and test needs.
- Preserve mock adapter for default tests.

Exit criteria:
- Manual mode never silently falls back.
- Auto uses only enabled, configured, capability-compatible models.
- Fallback and retry policy tests pass.
- Provider/model identity is saved with messages.
- No secrets reach the browser/logs.
- Existing history works across model switches.

### Phase 3 — Unified history, memory and Decision Memory foundations

Tasks:
- Paginated conversation history and project association.
- Memory Ledger CRUD and source provenance.
- User-visible memory review/confirmation/edit/delete.
- Relevant-memory retrieval policy.
- Decision record capture, options, rationale, evidence and status.
- Decision outcome/review workflow.

Exit criteria:
- Memory is separate from raw conversation history.
- User can inspect/edit/delete memory.
- Memory inclusion per request is controlled and explainable.
- Decisions are not auto-approved merely because they were discussed.
- Provenance is retained.

### Phase 4 — Universal Continuity Engine

Tasks:
- Task/project state schema and versioned snapshots.
- Capture goal, instructions, constraints, progress, open questions and next steps.
- Link snapshots to source messages/files/decisions.
- Generate a handoff context for a selected model.
- Context minimisation, context-window-aware assembly and user preview.
- Resume work on a different configured model.

Exit criteria:
- A project can be resumed across two different configured models using BKP continuity data.
- Snapshot content is inspectable and correctable.
- No irrelevant/private workspace data is included.

### Phase 5 — Living Knowledge Graph

Tasks:
- Entity/relation schema and provenance model.
- Extraction suggestions from messages and files.
- User confirmation/edit/merge/reject flows.
- Graph search and project/workspace views.
- Evidence links and confidence/temporal qualifiers.
- Permission-aware retrieval.

Exit criteria:
- User can inspect graph nodes/relations and original sources.
- AI-extracted suggestions are distinguishable from confirmed facts.
- Corrections and deletions propagate correctly.

### Phase 6 — AI Council

Tasks:
- Council session and participant model.
- User selects question, models and task roles.
- Independent model runs with explicit data-sharing consent.
- Capture individual contributions and usage.
- Optional critique/comparison stage.
- Synthesis with disagreement/uncertainty reporting.
- Partial failure handling, timeouts and budget controls.

Exit criteria:
- Council records every participant and actual response.
- Synthesis cites/links the individual contributions.
- Missing responses are not presented as agreement.
- User can inspect and compare the result.

### Phase 7 — Files and document workflows

Tasks:
- Secure upload and S3-compatible storage abstraction.
- Metadata, access control, scanning/validation and lifecycle management.
- Supported document text extraction and analysis pipeline.
- Connect files to conversations/projects/memory/knowledge/decisions.
- Search and source citations in document answers.

Exit criteria:
- Files are accessible only to authorised users/workspaces.
- Document outputs point back to source pages/sections where supported.
- File deletion and retention work as documented.

### Phase 8 — PWA, mobile polish and offline shell

Tasks:
- PWA manifest, service worker and installability.
- Mobile-first chat/navigation and responsive desktop layout.
- Accessible controls, keyboard interaction and screen-reader checks.
- Offline app shell and safe draft strategy if approved.
- Never cache private API responses by default.

Exit criteria:
- Installable on supported mobile browsers.
- Core app navigation remains usable on mobile.
- Private data is not accidentally cached/shared.
- Online/offline/error states are clear.

### Phase 9 — Business workspaces and SaaS controls

Tasks:
- Business workspace creation and membership.
- Roles/permissions and invitation lifecycle.
- Shared project/file/knowledge access.
- Tenant isolation/audit coverage.
- Usage quotas and plans.
- Billing integration only after pricing/business model and provider selection are approved.
- Admin/support controls.

Exit criteria:
- Tenant isolation tests pass.
- Usage controls are enforced server-side.
- Billing is tested without uncontrolled real charges.

### Phase 10 — Production deployment and launch readiness

Tasks:
- Select portable frontend/API/database/storage providers based on verified current limits/costs.
- Configure domain, TLS and managed secrets.
- Production migrations and rollback plan.
- Scheduled backups and restore drill.
- Health checks, logs, monitoring and alerts.
- Rate limits, abuse controls and incident response basics.
- Load/security/E2E testing.
- Privacy notice and provider data disclosure.

Exit criteria:
- Authenticated production deployment.
- Restore tested from backup.
- Critical security findings resolved.
- No unauthenticated conversation API.
- Costs and usage limits understood.
- Rollback and provider migration procedures documented.

---

# PART H — QUALITY, TESTING AND ACCEPTANCE

## 19. Definition of done for every milestone

A milestone is not complete merely because code has been written or a PR has been opened.

Required evidence:
1. Requirements and scope documented.
2. Existing code inspected and preserved where practical.
3. TypeScript/type checks passed.
4. Relevant unit tests passed.
5. Integration tests passed against an authorised test environment where required; otherwise clearly marked skipped.
6. Production build passed.
7. Dependency audit completed and findings addressed or documented.
8. Security and ownership checks completed for affected routes/data.
9. Migration reviewed and tested; destructive migration requires explicit approval and recovery plan.
10. Diff reviewed for accidental deletions, secrets, unrelated changes and formatting issues.
11. Documentation/development log updated.
12. PR summary states files changed, commands run, exact results, skipped checks and remaining risks.
13. No merge without human approval.

## 20. Cross-feature acceptance test plan

### Model and routing
- Mock adapter works without API key.
- Manual model route succeeds and does not silently fallback.
- Manual unavailable model returns a safe actionable error.
- Auto filters by verified capabilities, enabled state, authorised provider and budget.
- Fallback only occurs when enabled and safe.
- Usage and actual provider/model identity are persisted.

### Authentication and tenant isolation
- Expired session is rejected.
- Unauthenticated request is rejected.
- User A cannot read/update/delete/stream User B's conversation.
- Workspace member cannot exceed their role.
- Files, memory, knowledge graph and decisions enforce the same boundary.

### Memory and continuity
- Memory can be created, viewed, edited, confirmed and deleted.
- Each memory has provenance where available.
- User can exclude memory from a request.
- Continuity snapshot includes relevant state and source references.
- Cross-model handoff can resume the same project.
- Sensitive/unconfirmed data is not silently added to general memory.

### Knowledge graph and decisions
- Entity/relation is traceable to evidence.
- User can correct/reject an extracted suggestion.
- Decision alternatives/rationale/status/outcome remain linked.
- Superseding a decision preserves previous history.

### AI Council
- All participants are disclosed before dispatch.
- Partial model failure is correctly surfaced.
- The synthesis does not invent missing contributions or consensus.
- Usage ceilings prevent uncontrolled fan-out.

### PWA, files and operations
- Upload size/type validation works.
- User cannot fetch another tenant's file.
- Service worker does not cache private API responses.
- Backup can be restored.
- Health checks and failure handling are documented.

---

# PART I — WORKING RULES FOR COPILOT AND HUMAN APPROVALS

## 21. Development autonomy policy (consolidated)

Copilot should act as an autonomous engineering agent for routine development, while protecting the repository.

### Allowed routine work
- Inspect repository and relevant configuration.
- Create files and edit source/configuration in place when safe.
- Install necessary dependencies after checking compatibility/advisories.
- Run tests, type checks, builds and non-destructive inspections.
- Fix ordinary bugs and update documentation.
- Prepare feature branches and pull requests.
- Report exact changes and test evidence.

### Preserve existing project
- Preserve root package/workspace configuration.
- Never delete root `package.json`.
- Do not delete existing source files merely to replace their contents.
- Prefer in-place edits.
- Preserve known working functionality.
- Inspect changes before staging/committing.
- Do not discard uncommitted user/project work.

### Explicit approval required
- Deleting existing files or data.
- Destructive database operations or migrations.
- Changing database credentials or production secrets.
- Major security/critical infrastructure configuration changes.
- Enabling paid usage, subscriptions or external charges.
- Production deployment.
- Merging into `main`.
- Actions that expose private data or make the unauthenticated API public.

If an action is denied, do not retry it with an alternative patch/command that achieves the same prohibited result. Explain the blocker and offer a safe alternative. A denied credential change must stay denied until explicitly re-authorised.

### Required task workflow
1. Read this master blueprint and the current autonomy policy.
2. Inspect the actual branch, worktree, files and relevant tests.
3. Confirm task scope and prerequisites.
4. Plan the smallest safe change.
5. Implement the bounded feature in a dedicated branch.
6. Run appropriate checks and record exact output/results.
7. Inspect the diff for unrelated changes/secrets/deletions.
8. Update docs and PR summary.
9. Leave merge/deployment/paid actions for human approval.

---

# PART J — IMMEDIATE NEXT ACTIONS

## 22. Current state and what happens next

At the point this blueprint was prepared:

- Copilot completed the Milestone 1 implementation branch and final review document.
- Copilot reported that commit `618ce4f` contains only `PR-1-Final-Review.pdf` and matches the feature branch remote tip.
- PR #1 was reported open and unmerged.
- The final review supports only conditional local-only readiness.
- Copilot's included AI credit usage was reported at approximately 90%; preserve the remaining allowance rather than issuing repeated checks.
- The separate Master Registry/Router specification and Copilot autonomy policy exist as supporting documents; this master blueprint consolidates their relevant requirements.

### Immediate sequence

1. **Pause Copilot** until its included credits reset or until an explicitly authorised need arises.
2. **Review PR #1 manually** in GitHub: inspect Files changed, commits and checks. Do not merge based only on the summary PDF.
3. **Inspect Codespaces worktree separately** for the reported uncommitted `.env.example`, `README.md`, `docker-compose.yml` changes and untracked implementation-plan PDF. Do not discard or commit blindly.
4. **Decide PR #1 merge status** as a local-only foundation, recognising that authentication and live PostgreSQL validation remain outstanding.
5. **Prepare Phase 1 authentication/ownership task** before any public or multi-user use.
6. **Prepare Phase 2 provider/model registry implementation** to run against mock providers first, with real provider integration only when an authorised key is available.
7. Continue planning the five signature features with their database/API dependencies before asking Copilot to code them.

## 23. First next Copilot task template

Use this only after PR #1 has been reviewed and its merge/base-branch state is clear, and after Copilot credits are available. Do not paste this while another task is active.

> Read `BKP_AI_Master_Product_Architecture_and_Execution_Blueprint.md` completely and follow the Development Autonomy Policy within it. First inspect the repository, current branch, worktree and PR #1 merge status. Do not assume the worktree is clean. Do not discard or stage pre-existing changes. Report any mismatch or uncommitted work before modifying it. Start only the next approved milestone and create a new feature branch. Preserve Milestone 1 code and all working behaviour. Build frontend and backend together as a vertical slice. Use mock providers for tests and do not require paid API calls. Do not modify database credentials, production secrets, or critical configuration without explicit approval. Run the required type checks, tests, build, migration checks where authorised, dependency audit and diff review. Do not merge or deploy. Finish with exact files changed, commands run, results, skipped checks and remaining limitations.

---

# PART K — DECISIONS STILL TO CONFIRM

The following items are not fully locked by the available project discussions. Do not silently decide them during implementation.

1. **Authentication product choice:** select the library and login methods after checking current repository compatibility and deployment needs.
2. **Provider credential model:** server-managed keys for a hosted service, optional user BYOK, or a mixed model. BYOK must be securely encrypted and user-isolated if introduced.
3. **First real providers:** choose based on the user's available authorised API access, supported features, data terms and costs; do not assume all ecosystem providers are launch integrations.
4. **Memory defaults:** confirm opt-in/approval behaviour and retention settings before launch.
5. **Business roles:** decide the initial role set and invitation model before business workspaces ship.
6. **Pricing/billing:** do not implement paid plans or connect a payment processor until pricing, limits and business model are approved.
7. **Hosting provider:** select only after verifying current free-tier limits, cold starts, storage, database costs, region, backups and exit/migration options.
8. **Search/vector technology:** start simple; choose embeddings/vector storage only when tested needs justify the dependency and cost.
9. **Native Android app:** not an initial requirement; revisit only if PWA limitations or user demand justify it.

---

# FINAL PROJECT STATEMENT

BKP AI is being built as a secure, portable, provider-independent personal and business AI workspace. Its competitive foundation is not merely access to many models; it is the durable BKP layer that preserves continuity, user-controlled memory, connected knowledge, multi-model deliberation and decision history across providers.

The implementation must remain incremental, testable, privacy-aware and zero-cost-first. Existing code is to be preserved and improved, not repeatedly rebuilt. No feature is considered complete until its behaviour, tests, security boundaries and user controls are verified.
