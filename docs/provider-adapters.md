# Provider adapter contract and onboarding

BKP AI uses a provider registry and a normalized chat contract. Provider integrations belong in adapters; the frontend and conversation store depend only on stable provider/model identifiers and normalized messages.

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

No integrations beyond the mock provider are implemented in Milestone 1.

| Category | Examples to support later |
|---|---|
| Vendor/service adapters | OpenAI, Anthropic, Google Gemini, DeepSeek, xAI Grok, Microsoft AI services, Mistral, Cohere, Perplexity |
| Gateway adapter | OpenRouter |
| Local inference adapter | Ollama |
| Model families available through vendor, gateway, or local adapters | Meta Llama, Alibaba Qwen |

Adding an adapter should not require changing conversation persistence or the shared frontend API contract.
