import type { ModelDescriptor, NormalizedMessage, ProviderDescriptor } from "@bkp-ai/shared";
import type { NormalizedChatRequest, ProviderAdapter, ProviderStreamEvent } from "@bkp-ai/ai-core";

type FetchLike = typeof fetch;

function validatedModel(value: string | undefined, fallback: string, providerName: string): string | undefined {
  const model = value?.trim() || fallback;
  if (model.length > 256 || /[\u0000-\u001f\u007f]/.test(model)) {
    throw new Error(`${providerName} model must be a single-line value no longer than 256 characters`);
  }
  return model;
}

function validatedCredential(value: string | undefined, providerName: string): string | undefined {
  const credential = value?.trim();
  if (!credential) return undefined;
  if (credential.length > 4096 || /[\u0000-\u001f\u007f]/.test(credential)) {
    throw new Error(`${providerName} API credential must be a single-line value no longer than 4096 characters`);
  }
  return credential;
}

async function assertSuccessfulResponse(response: Response, provider: string): Promise<void> {
  if (response.ok) return;
  await response.body?.cancel().catch(() => undefined);
  throw new Error(`${provider} request failed (HTTP ${response.status})`);
}

async function* readEventStream(response: Response): AsyncIterable<string> {
  if (!response.body) throw new Error("Provider returned an empty stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let streamEnded = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          if (data.length > 0) yield data.join("\n");
          data = [];
        } else if (line.startsWith("data:")) {
          data.push(line.slice(5).trimStart());
        }
      }
      if (done) {
        // A server may close immediately after its last data line without the
        // optional final newline/event separator. Dispatch that event too.
        if (buffer.startsWith("data:")) data.push(buffer.slice(5).trimStart());
        if (data.length > 0) yield data.join("\n");
        streamEnded = true;
        break;
      }
    }
  } finally {
    // A consumer can stop at [DONE] or disconnect before the provider closes
    // its body. Cancel the upstream reader so the HTTP connection is released.
    if (!streamEnded) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function requireTextMessages(messages: readonly NormalizedMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  if (messages.some((message) => message.role === "tool" || Array.isArray(message.content))) {
    throw new Error("This provider adapter currently supports text messages only");
  }
  return messages.filter((message) => message.role !== "system")
    .map((message) => ({ role: message.role as "user" | "assistant", content: message.content as string }));
}

export class OpenAIProvider implements ProviderAdapter {
  readonly descriptor: ProviderDescriptor = {
    id: "openai",
    displayName: "OpenAI API",
    kind: "vendor",
    description: "OpenAI API access through a server-side credential.",
    defaultModelId: "gpt-5.4-mini",
    capabilities: { streaming: true },
  };
  private readonly model: ModelDescriptor = {
    id: "gpt-5.4-mini",
    providerId: "openai",
    displayName: "GPT-5.4 mini",
    capabilities: { streaming: true },
  };

  private readonly apiKey: string | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(apiKey: string | undefined, fetchImpl: FetchLike = fetch) {
    this.apiKey = validatedCredential(apiKey, "OpenAI");
    this.fetchImpl = fetchImpl;
  }

  async listModels(): Promise<readonly ModelDescriptor[]> {
    return [{ ...this.model, availability: this.apiKey ? { available: true } : { available: false, reason: "Server credential is not configured" } }];
  }

  async *streamChat(request: NormalizedChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    if (!this.apiKey) throw new Error("OpenAI provider is not configured");
    if (request.modelId !== this.model.id) throw new Error("OpenAI model is unavailable");
    const system = request.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
    const messages = requireTextMessages(request.messages);
    const response = await this.fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal,
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ model: this.model.id, messages: [...(system ? [{ role: "system", content: system }] : []), ...messages], stream: true, stream_options: { include_usage: true }, max_completion_tokens: request.options?.maxOutputTokens ?? 4096 }),
    });
    await assertSuccessfulResponse(response, "OpenAI");
    let hasText = false;
    for await (const data of readEventStream(response)) {
      if (data === "[DONE]") break;
      let event: { choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
      try { event = JSON.parse(data) as typeof event; } catch { continue; }
      const choice = event.choices?.[0];
      if (choice?.delta?.content) {
        hasText = true;
        yield { type: "text_delta", text: choice.delta.content };
      }
      if (event.usage) yield { type: "usage", inputTokens: event.usage.prompt_tokens, outputTokens: event.usage.completion_tokens, totalTokens: event.usage.total_tokens };
      if (choice?.finish_reason) yield { type: "finish", reason: choice.finish_reason === "stop" ? "stop" : choice.finish_reason === "length" ? "length" : choice.finish_reason === "tool_calls" ? "tool_calls" : "other" };
    }
    if (!hasText) throw new Error("OpenAI returned no text content");
  }
}

export class AnthropicProvider implements ProviderAdapter {
  readonly descriptor: ProviderDescriptor = {
    id: "anthropic",
    displayName: "Anthropic API",
    kind: "vendor",
    description: "Anthropic Messages API access through a server-side credential.",
    defaultModelId: "claude-sonnet-5-6",
    capabilities: { streaming: true },
  };
  private readonly model: ModelDescriptor = {
    id: "claude-sonnet-5-6",
    providerId: "anthropic",
    displayName: "Claude Sonnet 5.6",
    capabilities: { streaming: true },
  };

  private readonly apiKey: string | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(apiKey: string | undefined, fetchImpl: FetchLike = fetch) {
    this.apiKey = validatedCredential(apiKey, "Anthropic");
    this.fetchImpl = fetchImpl;
  }

  async listModels(): Promise<readonly ModelDescriptor[]> {
    return [{ ...this.model, availability: this.apiKey ? { available: true } : { available: false, reason: "Server credential is not configured" } }];
  }

  async *streamChat(request: NormalizedChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    if (!this.apiKey) throw new Error("Anthropic provider is not configured");
    if (request.modelId !== this.model.id) throw new Error("Anthropic model is unavailable");
    const system = request.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
    const messages = requireTextMessages(request.messages);
    const response = await this.fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal,
      headers: { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01", "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ model: this.model.id, max_tokens: request.options?.maxOutputTokens ?? 4096, ...(system ? { system } : {}), messages, stream: true }),
    });
    await assertSuccessfulResponse(response, "Anthropic");
    let hasText = false;
    for await (const data of readEventStream(response)) {
      let event: { type?: string; delta?: { type?: string; text?: string; stop_reason?: string | null }; message?: { usage?: { input_tokens?: number } }; usage?: { output_tokens?: number } };
      try { event = JSON.parse(data) as typeof event; } catch { continue; }
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
        hasText = true;
        yield { type: "text_delta", text: event.delta.text };
      }
      if (event.type === "message_start" && event.message?.usage) yield { type: "usage", inputTokens: event.message.usage.input_tokens };
      if (event.type === "message_delta") {
        if (event.usage) yield { type: "usage", outputTokens: event.usage.output_tokens };
        if (event.delta?.stop_reason) yield { type: "finish", reason: event.delta.stop_reason === "end_turn" || event.delta.stop_reason === "stop_sequence" ? "stop" : event.delta.stop_reason === "max_tokens" ? "length" : event.delta.stop_reason === "tool_use" ? "tool_calls" : "other" };
      }
    }
    if (!hasText) throw new Error("Anthropic returned no text content");
  }
}

interface CompatibleProviderConfig {
  id: string;
  displayName: string;
  description: string;
  endpoint: string;
  credential?: string;
  model?: string;
  defaultModel: string;
  kind?: ProviderDescriptor["kind"];
  unavailableReason?: string;
  fetchImpl?: FetchLike;
  extraHeaders?: Record<string, string>;
  additionalModels?: string[];
}

/** Shared OpenAI chat-completions wire format for explicitly configured compatible endpoints. */
class OpenAICompatibleProvider implements ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  private readonly models: ModelDescriptor[];
  private readonly credential: string | undefined;
  private readonly endpoint: string;
  private readonly fetchImpl: FetchLike;
  private readonly extraHeaders: Record<string, string>;
  private readonly unavailableReason: string;

  constructor(config: CompatibleProviderConfig) {
    const credential = validatedCredential(config.credential, config.displayName);
    this.credential = credential;
    this.endpoint = config.endpoint;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.extraHeaders = config.extraHeaders ?? {};
    this.unavailableReason = config.unavailableReason ?? "Server credential is not configured";
    const allModelIds = [config.defaultModel, ...(config.additionalModels ?? [])];
    this.models = allModelIds.map((m) => ({ id: m, providerId: config.id, displayName: m, capabilities: { streaming: true } }));
    const primaryModel = validatedModel(config.model, config.defaultModel, config.displayName)!;
    this.descriptor = {
      id: config.id,
      displayName: config.displayName,
      kind: config.kind ?? "vendor",
      description: config.description,
      defaultModelId: primaryModel,
      capabilities: { streaming: true },
    };
  }

  async listModels(): Promise<readonly ModelDescriptor[]> {
    return this.models.map((m) => ({ ...m, availability: this.credential ? { available: true } : { available: false, reason: this.unavailableReason } }));
  }

  async *streamChat(request: NormalizedChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    if (!this.credential) throw new Error(`${this.descriptor.displayName} provider is not configured`);
    const model = this.models.find((m) => m.id === request.modelId);
    if (!model) throw new Error(`${this.descriptor.displayName} model is unavailable`);
    const system = request.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
    const messages = requireTextMessages(request.messages);
    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      signal,
      headers: { Authorization: `Bearer ${this.credential}`, "Content-Type": "application/json", Accept: "text/event-stream", ...this.extraHeaders },
      body: JSON.stringify({ model: request.modelId, messages: [...(system ? [{ role: "system", content: system }] : []), ...messages], stream: true, max_tokens: request.options?.maxOutputTokens ?? 4096 }),
    });
    await assertSuccessfulResponse(response, this.descriptor.displayName);
    let hasText = false;
    for await (const data of readEventStream(response)) {
      if (data === "[DONE]") break;
      let event: { error?: unknown; choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
      try { event = JSON.parse(data) as typeof event; } catch { continue; }
      if (event.error) throw new Error(`${this.descriptor.displayName} returned a streaming error`);
      const choice = event.choices?.[0];
      if (choice?.delta?.content) {
        hasText = true;
        yield { type: "text_delta", text: choice.delta.content };
      }
      if (event.usage) yield { type: "usage", inputTokens: event.usage.prompt_tokens, outputTokens: event.usage.completion_tokens, totalTokens: event.usage.total_tokens };
      if (choice?.finish_reason) {
        if (choice.finish_reason === "error") throw new Error(`${this.descriptor.displayName} returned a streaming error`);
        yield { type: "finish", reason: choice.finish_reason === "stop" ? "stop" : choice.finish_reason === "length" ? "length" : choice.finish_reason === "tool_calls" ? "tool_calls" : "other" };
      }
    }
    if (!hasText) throw new Error(`${this.descriptor.displayName} returned no text content`);
  }
}

export class GroqProvider extends OpenAICompatibleProvider {
  constructor(apiKey: string | undefined, model?: string, fetchImpl?: FetchLike) {
    super({ id: "groq", displayName: "Groq", description: "Groq API access through a server-side credential.", endpoint: "https://api.groq.com/openai/v1/chat/completions", credential: apiKey, model, defaultModel: "llama-3.3-70b-versatile", fetchImpl });
  }
}

export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor(apiKey: string | undefined, model?: string, fetchImpl?: FetchLike) {
    super({ id: "openrouter", displayName: "OpenRouter", kind: "gateway", description: "OpenRouter API access through a server-side credential.", endpoint: "https://openrouter.ai/api/v1/chat/completions", credential: apiKey, model, defaultModel: "openai/gpt-4o-mini", fetchImpl });
  }
}

export class CloudflareWorkersAIProvider extends OpenAICompatibleProvider {
  constructor(apiToken: string | undefined, accountId: string | undefined, model?: string, fetchImpl?: FetchLike) {
    const credential = validatedCredential(apiToken, "Cloudflare Workers AI");
    const account = accountId?.trim();
    if (account && !/^[a-f\d]{32}$/i.test(account)) throw new Error("Cloudflare Workers AI account ID must be a 32-character hexadecimal ID");
    // Support multiple models via comma-separated CLOUDFLARE_WORKERS_AI_MODELS env var
    const models = model ? model.split(",").map((m) => m.trim()).filter(Boolean) : undefined;
    const primaryModel = models?.[0] ?? "@cf/zai-org/glm-4.7-flash";
    const additionalModels = models?.slice(1) ?? ["@cf/google/gemma-4-26b-a4b-it", "@cf/nvidia/nemotron-3-120b-a12b"];
    super({ id: "cloudflare-workers-ai", displayName: "Cloudflare Workers AI", description: "Cloudflare Workers AI through its OpenAI-compatible chat API.", endpoint: `https://api.cloudflare.com/client/v4/accounts/${account || "unconfigured"}/ai/v1/chat/completions`, credential: credential && account ? credential : undefined, unavailableReason: "Cloudflare API token and 32-character account ID are both required", model: primaryModel, defaultModel: primaryModel, fetchImpl, additionalModels });
  }
}

export class GeminiProvider implements ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  private readonly model: ModelDescriptor;
  private readonly apiKey: string | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(apiKey: string | undefined, model?: string, fetchImpl: FetchLike = fetch) {
    this.apiKey = validatedCredential(apiKey, "Google Gemini");
    this.fetchImpl = fetchImpl;
    const modelId = validatedModel(model, "gemini-2.5-flash", "Google Gemini")!;
    this.descriptor = { id: "gemini", displayName: "Google Gemini", kind: "vendor", description: "Gemini API access through a server-side credential.", defaultModelId: modelId, capabilities: { streaming: true } };
    this.model = { id: modelId, providerId: "gemini", displayName: modelId, capabilities: { streaming: true } };
  }

  async listModels(): Promise<readonly ModelDescriptor[]> {
    return [{ ...this.model, availability: this.apiKey ? { available: true } : { available: false, reason: "Server credential is not configured" } }];
  }

  async *streamChat(request: NormalizedChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    if (!this.apiKey) throw new Error("Google Gemini provider is not configured");
    if (request.modelId !== this.model.id) throw new Error("Google Gemini model is unavailable");
    if (request.messages.some((message) => message.role === "tool" || Array.isArray(message.content))) throw new Error("Google Gemini adapter currently supports text messages only");
    const system = request.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
    const contents = request.messages.filter((message) => message.role !== "system").map((message) => ({ role: message.role === "assistant" ? "model" : "user", parts: [{ text: message.content as string }] }));
    const response = await this.fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model.id)}:streamGenerateContent?alt=sse`, {
      method: "POST", signal,
      headers: { "x-goog-api-key": this.apiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents, generationConfig: { maxOutputTokens: request.options?.maxOutputTokens ?? 4096 } }),
    });
    await assertSuccessfulResponse(response, "Google Gemini");
    let hasText = false;
    for await (const data of readEventStream(response)) {
      let event: { error?: unknown; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } };
      try { event = JSON.parse(data) as typeof event; } catch { continue; }
      if (event.error) throw new Error("Google Gemini returned a streaming error");
      for (const part of event.candidates?.[0]?.content?.parts ?? []) if (part.text) {
        hasText = true;
        yield { type: "text_delta", text: part.text };
      }
      if (event.usageMetadata) yield { type: "usage", inputTokens: event.usageMetadata.promptTokenCount, outputTokens: event.usageMetadata.candidatesTokenCount, totalTokens: event.usageMetadata.totalTokenCount };
      const finish = event.candidates?.[0]?.finishReason;
      if (finish) yield { type: "finish", reason: finish === "STOP" ? "stop" : finish === "MAX_TOKENS" ? "length" : finish === "TOOL_CODE" ? "tool_calls" : "other" };
    }
    if (!hasText) throw new Error("Google Gemini returned no text content");
  }
}
