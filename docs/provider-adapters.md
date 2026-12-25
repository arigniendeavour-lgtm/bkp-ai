# Provider adapter contract and onboarding

BKP AI uses a provider registry and a normalized chat contract. Provider integrations belong in adapters; the frontend and conversation store depend only on stable provider/model identifiers and normalized messages.

The approved strategy is documented in [Architecture v2.0](architecture-v2.md): BKP uses a hybrid model with BKP-owned intelligence and server-side integrations to multiple providers where supported. The repository implements a deterministic mock adapter plus OpenAI, Anthropic, Gemini, Groq, Cloudflare Workers AI, and OpenRouter adapters. A vendor adapter appears configured when its backend credentials (and Cloudflare account ID) are present; this configuration signal does not validate the credential or model entitlement. Successful live use is separate evidence. Mock responses are simulated and must not be described as real AI provider access. Consumer subscriptions do not automatically provide API access; each integration must follow the provider's current authentication and product policies. Keep credentials backend-only.

The API reads provider settings from server environment variables only. Gemini uses `GEMINI_API_KEY` and optional `GEMINI_MODEL`; Groq uses `GROQ_API_KEY` and optional `GROQ_MODEL`; Workers AI requires both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, plus optional `CLOUDFLARE_WORKERS_AI_MODEL`; OpenRouter uses `OPENROUTER_API_KEY` and optional `OPENROUTER_MODEL`. The defaults are `gemini-2.5-flash`, `llama-3.3-70b-versatile`, `@cf/meta/llama-3.1-8b-instruct`, and `openai/gpt-4o-mini`. Provider/model availability can change; set a currently supported model explicitly for the target account. The three compatible chat adapters use OpenAI chat-completions message framing, while Gemini uses its native `streamGenerateContent` format. All four support text streaming and usage where the provider reports it; image and tool message forwarding are not implemented. Credentials and model IDs are trimmed and checked for safe single-line length, and invalid credentials fail startup without echoing their value. BKP sends the submitted conversation and any project context added by the API to only the selected provider; provider billing and data-handling terms apply. No live provider request has been made in this environment.

Provider references: [Gemini generate content](https://ai.google.dev/api/generate-content), [Groq chat completions](https://console.groq.com/docs/api-reference), [Cloudflare Workers AI OpenAI-compatible endpoint](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/), and [OpenRouter streaming](https://openrouter.ai/docs/api_reference/streaming).

`PROVIDER_REQUEST_TIMEOUT_MS` sets the normal chat stream deadline (default `120000`, accepted range 1–300000 ms). Timeout aborts the adapter request and returns the same safe user-facing stream error as other provider failures. It does not automatically retry or switch providers. AI Council has a separate 20-second per-participant default and retains partial failures.

## Local provider configuration

1. Create API credentials through the provider's official developer account and billing controls. Consumer ChatGPT or Claude subscriptions do not substitute for API access.
2. Copy `.env.example` to `.env` in the repository root. `.env` is gitignored; Node does not load it automatically. In the API terminal, run `set -a; . ./.env; set +a` before starting the API, or export the keys directly in that process environment. Do not use `VITE_*` variables or place credentials in browser settings.
3. Restart the API and inspect **Settings → Providers**. The catalog reports configured availability, not verified account entitlement. Select a vendor model and make a small request to establish live connectivity. Never paste key values into logs or issue text.
4. If a credential was exposed, revoke it in the provider account and replace it through the server's secret configuration.

For production, configure keys through the hosting platform's server-only secret store. Set `NODE_ENV=production`, `STORAGE_DRIVER=postgres`, `DATABASE_URL` to the deployment database, and `CORS_ORIGINS` to exact HTTPS web origins. The API refuses production startup without explicit exact HTTPS origins. Set `HOST` to the interface reachable by a trusted reverse proxy (commonly `0.0.0.0` inside a private container network); do not expose the API directly without a network policy. Enable database TLS as required by the database provider and use separate credentials per environment. See the [deployment readiness and operations guide](deployment-readiness.md) for the release procedure, backup requirements, and current blockers. No deployment has been prepared or executed in this checkout.

## Keep these concepts separate

- **Provider adapter:** a runnable integration with one service or runtime. Its stable `id` identifies where a request is sent.
- **Model:** a selectable model offered by an adapter. Its `id` is interpreted by that adapter; persist it together with the adapter's `providerId`.
- **Gateway:** an adapter that routes requests to models from other vendors. OpenRouter is a gateway, not a model vendor. Persist the gateway adapter ID and the gateway's model ID so history accurately records the path used.
- **Local inference:** an adapter for a local model runtime such as Ollama. Its models use the same normalized contract; runtime connection settings remain server-side.

Model families such as Meta Llama and Alibaba Qwen can be exposed by a vendor service, a gateway, or local inference. The selected adapter and model identifier—not the model-family name alone—determine how a request is routed.

## TypeScript contract

Implement `ProviderAdapter` from `@bkp-ai/ai-core`:

```ts
interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  listModels(): Promise<readonly ModelDescriptor[]>;
  streamChat(
    request: NormalizedChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ProviderStreamEvent>;
}
```

The request contains normalized `system`, `user`, `assistant`, or `tool` messages and a model ID. Adapters yield normalized text deltas, optional token usage, and a finish reason. The HTTP API maps text deltas and final messages to the common `ChatStreamEvent` format. Adapters must honor cancellation where possible and must not expose credentials in descriptors, logs, or returned errors.

`ProviderDescriptor.kind` distinguishes `vendor`, `gateway`, `local`, and `mock`. Descriptors advertise common capabilities; models may refine those capabilities. Provider-only options belong in the adapter's `providerOptions` and must not become required frontend fields or conversation-storage columns. Unknown extensions are metadata, not a replacement for the normalized message/stream contract.

## Onboarding a provider

1. Add an adapter in `packages/providers` implementing `ProviderAdapter`; keep SDK or HTTP details inside that adapter.
2. Give it a stable adapter ID, kind, safe display metadata, default model ID, and capability flags.
3. Implement `listModels()` with adapter-scoped model IDs and accurately reported per-model capabilities.
4. Translate normalized messages and request options to the provider API; translate provider streaming events back to `ProviderStreamEvent`.
5. Handle cancellation, timeouts, provider errors, and usage metadata without leaking secrets or provider response bodies.
6. Register it in `createDefaultProviderRegistry()` (or a future configuration-driven registry), add adapter contract tests, and test that the API catalog and chat flow require no frontend or storage changes.
7. Document required server-side environment configuration and any provider-specific options. Never put credentials in web build variables.

## Planned ecosystem

The current catalog includes Mock, OpenAI, Anthropic, Gemini, Groq, Cloudflare Workers AI, and OpenRouter. The catalog and adapter interface do not by themselves mean a provider is connected; live connectivity requires configured server credentials and a successful real request.

| Category | Examples to support later |
|---|---|
| Vendor/service adapters | OpenAI, Anthropic, Google Gemini, Groq, Cloudflare Workers AI, DeepSeek, xAI, Microsoft AI services, Mistral, Cohere, Perplexity |
| Gateway adapter | OpenRouter |
| Local inference adapter | Ollama |
| Model families available through vendor, gateway, or local adapters | Meta Llama, Alibaba Qwen |

Adding an adapter should not require changing conversation persistence or the shared frontend API contract.
