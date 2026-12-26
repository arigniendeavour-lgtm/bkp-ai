import { describe, expect, it, vi } from "vitest";
import { AnthropicProvider, CloudflareWorkersAIProvider, GeminiProvider, GroqProvider, OpenAIProvider, OpenRouterProvider, createDefaultProviderRegistry } from "@bkp-ai/providers";

function eventStream(lines: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function openEventStream(chunks: string[], onCancel: () => void): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    },
    cancel() { onCancel(); },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("configured provider adapters", () => {
  it("registers all providers and leaves missing credentials unavailable without fallback", async () => {
    const registry = createDefaultProviderRegistry({});
    const catalog = await registry.listCatalog();
    const expected = ["mock", "openai", "anthropic", "gemini", "groq", "cloudflare-workers-ai", "openrouter"];
    expect(catalog.map((entry) => entry.provider.id)).toEqual(expected);
    for (const id of ["gemini", "groq", "cloudflare-workers-ai", "openrouter"]) {
      expect(catalog.find((entry) => entry.provider.id === id)?.models[0]?.availability).toMatchObject({ available: false });
    }
    const unusedFetch = vi.fn<typeof fetch>();
    const missing = [
      new GeminiProvider(undefined, undefined, unusedFetch),
      new GroqProvider(undefined, undefined, unusedFetch),
      new CloudflareWorkersAIProvider(undefined, "0123456789abcdef0123456789abcdef", undefined, unusedFetch),
      new OpenRouterProvider(undefined, undefined, unusedFetch),
    ];
    for (const adapter of missing) {
      await expect(async () => {
        for await (const _event of adapter.streamChat({ modelId: adapter.descriptor.defaultModelId, messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
      }).rejects.toThrow("provider is not configured");
    }
    expect(unusedFetch).not.toHaveBeenCalled();
    const configured = await createDefaultProviderRegistry({
      GEMINI_API_KEY: "synthetic-gemini", GROQ_API_KEY: "synthetic-groq", OPENROUTER_API_KEY: "synthetic-openrouter",
      CLOUDFLARE_API_TOKEN: "synthetic-cloudflare", CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    }).listCatalog();
    for (const id of ["gemini", "groq", "cloudflare-workers-ai", "openrouter"]) {
      expect(configured.find((entry) => entry.provider.id === id)?.models[0]?.availability).toMatchObject({ available: true });
    }
  });

  it("does not expose the mock provider in production", async () => {
    const catalog = await createDefaultProviderRegistry({ NODE_ENV: "production" }).listCatalog();
    expect(catalog.some((entry) => entry.provider.kind === "mock")).toBe(false);
  });

  it("validates Cloudflare account IDs and configured model strings", () => {
    expect(() => new CloudflareWorkersAIProvider("synthetic-token", "bad-account-id")).toThrow("32-character hexadecimal");
    expect(() => new GroqProvider("synthetic-key", "unsafe\nmodel")).toThrow("single-line value");
    expect(() => new GeminiProvider("synthetic-key", "x".repeat(257))).toThrow("256 characters");
  });

  it.each([
    { name: "Groq", make: (fetcher: typeof fetch) => new GroqProvider("synthetic-key", undefined, fetcher), endpoint: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.3-70b-versatile" },
    { name: "OpenRouter", make: (fetcher: typeof fetch) => new OpenRouterProvider("synthetic-key", undefined, fetcher), endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "openai/gpt-4o-mini" },
    { name: "Cloudflare Workers AI", make: (fetcher: typeof fetch) => new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, fetcher), endpoint: "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions", model: "@cf/zai-org/glm-4.7-flash" },
  ])("formats and streams $name chat completions, and surfaces authentication errors", async ({ name, make, endpoint, model }) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = make(fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: model, messages: [{ role: "system", content: "Use context" }, { role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([{ type: "text_delta", text: "Hello" }, { type: "usage", inputTokens: 3, outputTokens: 2, totalTokens: 5 }, { type: "finish", reason: "stop" }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(endpoint);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer synthetic-key" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ model, stream: true, messages: [{ role: "system", content: "Use context" }, { role: "user", content: "Hi" }] });

    const streamErrorFetch = vi.fn<typeof fetch>().mockResolvedValue(eventStream(['data: {"error":{"message":"private"}}\n\n']));
    await expect(async () => {
      for await (const _event of make(streamErrorFetch).streamChat({ modelId: model, messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow(`${name} returned a streaming error`);

    const failedFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("provider secret body", { status: 401 }));
    await expect(async () => {
      for await (const _event of make(failedFetch).streamChat({ modelId: model, messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow(`${name} request failed (HTTP 401)`);
    expect(failedFetch).toHaveBeenCalledTimes(1);
  });

  it("formats Gemini native streaming requests, usage, authentication and stream errors", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'data: {"candidates":[{"content":{"parts":[{"text":"Gemini answer"}]}}]}\n\n',
      'data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":3,"totalTokenCount":7}}\n\n',
    ]));
    const adapter = new GeminiProvider("synthetic-key", "gemini-test-model", fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: "gemini-test-model", messages: [{ role: "system", content: "System" }, { role: "assistant", content: "Prior" }, { role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([{ type: "text_delta", text: "Gemini answer" }, { type: "usage", inputTokens: 4, outputTokens: 3, totalTokens: 7 }, { type: "finish", reason: "stop" }]);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:streamGenerateContent?alt=sse");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ "x-goog-api-key": "synthetic-key" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ systemInstruction: { parts: [{ text: "System" }] }, contents: [{ role: "model", parts: [{ text: "Prior" }] }, { role: "user", parts: [{ text: "Hi" }] }] });

    const authFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("private body", { status: 401 }));
    await expect(async () => {
      for await (const _event of new GeminiProvider("synthetic-key", undefined, authFetch).streamChat({ modelId: "gemini-2.5-flash", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Google Gemini request failed (HTTP 401)");
    const streamErrorFetch = vi.fn<typeof fetch>().mockResolvedValue(eventStream(['data: {"error":{"message":"private"}}\n\n']));
    await expect(async () => {
      for await (const _event of new GeminiProvider("synthetic-key", undefined, streamErrorFetch).streamChat({ modelId: "gemini-2.5-flash", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Google Gemini returned a streaming error");
  });

  it("surfaces transport failures for each new provider without trying another adapter", async () => {
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("synthetic connection failure"));
    const adapters = [
      new GeminiProvider("synthetic-key", undefined, transport),
      new GroqProvider("synthetic-key", undefined, transport),
      new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, transport),
      new OpenRouterProvider("synthetic-key", undefined, transport),
    ];
    for (const adapter of adapters) {
      await expect(async () => {
        for await (const _event of adapter.streamChat({ modelId: adapter.descriptor.defaultModelId, messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
      }).rejects.toThrow("synthetic connection failure");
    }
    expect(transport).toHaveBeenCalledTimes(4);
  });

  it("keeps vendor models unavailable when server credentials are absent", async () => {
    const registry = createDefaultProviderRegistry({});
    const catalog = await registry.listCatalog();
    expect(catalog.find((entry) => entry.provider.id === "mock")?.availability.available).toBe(true);
    expect(catalog.find((entry) => entry.provider.id === "openai")?.models[0]?.availability).toMatchObject({ available: false });
    expect(catalog.find((entry) => entry.provider.id === "anthropic")?.models[0]?.availability).toMatchObject({ available: false });
  });

  it("treats empty and whitespace credentials as missing and never calls fetch", async () => {
    const openaiFetch = vi.fn<typeof fetch>();
    const anthropicFetch = vi.fn<typeof fetch>();
    const openai = new OpenAIProvider("   ", openaiFetch);
    const anthropic = new AnthropicProvider("\n\t", anthropicFetch);
    expect((await openai.listModels())[0]?.availability).toMatchObject({ available: false });
    expect((await anthropic.listModels())[0]?.availability).toMatchObject({ available: false });
    await expect(async () => {
      for await (const _event of openai.streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("OpenAI provider is not configured");
    await expect(async () => {
      for await (const _event of anthropic.streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Anthropic provider is not configured");
    expect(openaiFetch).not.toHaveBeenCalled();
    expect(anthropicFetch).not.toHaveBeenCalled();
  });

  it("rejects unsafe provider credentials without echoing them", () => {
    const secretWithHeaderBreak = "synthetic-secret\r\nX-Injected: value";
    expect(() => new OpenAIProvider(secretWithHeaderBreak)).toThrow("single-line value");
    expect(() => new AnthropicProvider("x".repeat(4097))).toThrow("4096 characters");
    try {
      new OpenAIProvider(secretWithHeaderBreak);
    } catch (error) {
      expect(error instanceof Error ? error.message : "").not.toContain("synthetic-secret");
    }
  });

  it("surfaces network connection failures to the server boundary for both vendors", async () => {
    const openaiFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed: connection refused"));
    const anthropicFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed: connection refused"));
    await expect(async () => {
      for await (const _event of new OpenAIProvider("synthetic-openai-key", openaiFetch).streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("connection refused");
    await expect(async () => {
      for await (const _event of new AnthropicProvider("synthetic-anthropic-key", anthropicFetch).streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("connection refused");
    expect(openaiFetch).toHaveBeenCalledTimes(1);
    expect(anthropicFetch).toHaveBeenCalledTimes(1);
  });

  it("normalizes OpenAI chat completion SSE and does not expose provider error bodies", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = new OpenAIProvider("synthetic-test-value", fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "system", content: "Keep context" }, { role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([
      { type: "text_delta", text: "Hello" },
      { type: "usage", inputTokens: 4, outputTokens: 2, totalTokens: 6 },
      { type: "finish", reason: "stop" },
    ]);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "gpt-5.4-mini", stream: true, messages: [{ role: "system", content: "Keep context" }, { role: "user", content: "Hi" }] });

    const failingFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"error":{"message":"private provider response"}}', { status: 401 }));
    const failingAdapter = new OpenAIProvider("synthetic-test-value", failingFetch);
    await expect(async () => {
      for await (const _event of failingAdapter.streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("OpenAI request failed (HTTP 401)");
    expect(failingFetch.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer synthetic-test-value" });
    expect(JSON.stringify(await failingAdapter.listModels())).not.toContain("synthetic-test-value");
  });

  it("preserves cancellation, sanitizes rate limits, and makes one provider attempt", async () => {
    const rateLimitedFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"error":{"message":"secret rate limit payload"}}', { status: 429 }));
    const adapter = new OpenAIProvider("synthetic-test-value", rateLimitedFetch);
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Check rate limit handling" }] })) { /* consume */ }
    }).rejects.toThrow("OpenAI request failed (HTTP 429)");
    expect(rateLimitedFetch).toHaveBeenCalledTimes(1);

    const anthropicAuthFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("private anthropic auth payload", { status: 401 }));
    await expect(async () => {
      for await (const _event of new AnthropicProvider("synthetic-anthropic-key", anthropicAuthFetch).streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Anthropic request failed (HTTP 401)");
    const anthropicRateFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response("private anthropic rate payload", { status: 429 }));
    await expect(async () => {
      for await (const _event of new AnthropicProvider("synthetic-anthropic-key", anthropicRateFetch).streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Anthropic request failed (HTTP 429)");

    const abortingFetch = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }));
    const abortAdapter = new AnthropicProvider("synthetic-test-value", abortingFetch);
    const controller = new AbortController();
    const iterator = abortAdapter.streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Cancel this request" }] }, controller.signal)[Symbol.asyncIterator]();
    const pending = iterator.next();
    controller.abort();
    await expect(pending).rejects.toHaveProperty("name", "AbortError");
    expect(abortingFetch).toHaveBeenCalledTimes(1);

    const openaiAbortingFetch = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }));
    const openaiController = new AbortController();
    const openaiIterator = new OpenAIProvider("synthetic-openai-key", openaiAbortingFetch).streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Cancel this request" }] }, openaiController.signal)[Symbol.asyncIterator]();
    const openaiPending = openaiIterator.next();
    openaiController.abort();
    await expect(openaiPending).rejects.toHaveProperty("name", "AbortError");
    expect(openaiAbortingFetch).toHaveBeenCalledTimes(1);
  });

  it("normalizes Anthropic Messages SSE and rejects unsupported message types before sending", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Answer"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}\n\n',
    ]));
    const adapter = new AnthropicProvider("synthetic-test-value", fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "system", content: "Be concise" }, { role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([
      { type: "usage", inputTokens: 5 },
      { type: "text_delta", text: "Answer" },
      { type: "usage", outputTokens: 3 },
      { type: "finish", reason: "stop" },
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ model: "claude-sonnet-5-6", system: "Be concise", messages: [{ role: "user", content: "Hi" }], stream: true });
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "tool", content: "unsupported" }] })) { /* consume */ }
    }).rejects.toThrow("text messages only");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed or empty success streams instead of reporting an empty completion", async () => {
    for (const adapter of [
      new OpenAIProvider("synthetic-openai-key", vi.fn<typeof fetch>().mockResolvedValue(eventStream(["data: {not-json}\n\n", "data: [DONE]\n\n"]))),
      new AnthropicProvider("synthetic-anthropic-key", vi.fn<typeof fetch>().mockResolvedValue(eventStream(["event: ping\ndata: {not-json}\n\n"]))),
    ]) {
      await expect(async () => {
        for await (const _event of adapter.streamChat({ modelId: adapter.descriptor.defaultModelId, messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
      }).rejects.toThrow("returned no text content");
    }
  });

  it("dispatches a final SSE data line without a newline and cancels the upstream after DONE", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'data: {"choices":[{"delta":{"content":"Complete"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}',
    ]));
    const adapter = new OpenAIProvider("synthetic-openai-key", fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([
      { type: "text_delta", text: "Complete" },
      { type: "usage", inputTokens: 7, outputTokens: 2, totalTokens: 9 },
      { type: "finish", reason: "stop" },
    ]);

    const doneCancel = vi.fn();
    const doneFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(openEventStream([
      'data: {"choices":[{"delta":{"content":"Answer"}}]}\n\n',
      "data: [DONE]\n\n",
    ], doneCancel));
    for await (const _event of new OpenAIProvider("synthetic-openai-key", doneFetch).streamChat({ modelId: "gpt-5.4-mini", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    expect(doneCancel).toHaveBeenCalledOnce();
  });

  it("cancels non-success response bodies before surfacing status-only failures", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode("sensitive body")); }, cancel }), { status: 429 });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
    await expect(async () => {
      for await (const _event of new AnthropicProvider("synthetic-anthropic-key", fetchMock).streamChat({ modelId: "claude-sonnet-5-6", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Anthropic request failed (HTTP 429)");
    expect(cancel).toHaveBeenCalledOnce();
  });

  // Cloudflare Workers AI specific tests
  it("reports Cloudflare Workers AI unavailable when credentials are missing", async () => {
    const registry = createDefaultProviderRegistry({});
    const catalog = await registry.listCatalog();
    const entry = catalog.find((e) => e.provider.id === "cloudflare-workers-ai");
    expect(entry?.models[0]?.availability).toMatchObject({ available: false });
  });

  it("reports Cloudflare Workers AI available when both credentials are configured", async () => {
    const registry = createDefaultProviderRegistry({
      CLOUDFLARE_API_TOKEN: "synthetic-cloudflare",
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    });
    const catalog = await registry.listCatalog();
    const entry = catalog.find((e) => e.provider.id === "cloudflare-workers-ai");
    expect(entry?.models.length).toBeGreaterThanOrEqual(1);
    expect(entry?.models[0]?.id).toBe("@cf/zai-org/glm-4.7-flash");
    expect(entry?.models[0]?.availability).toMatchObject({ available: true });
  });

  it("lists multiple Cloudflare models when MODELS env var is set", async () => {
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", "@cf/google/gemma-4-26b-a4b-it,@cf/nvidia/nemotron-3-120b-a12b");
    const models = await adapter.listModels();
    expect(models.map((m) => m.id)).toContain("@cf/google/gemma-4-26b-a4b-it");
    expect(models.map((m) => m.id)).toContain("@cf/nvidia/nemotron-3-120b-a12b");
    for (const m of models) {
      expect(m.availability).toMatchObject({ available: true });
    }
  });

  it("rejects streamChat for unknown Cloudflare model", async () => {
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, vi.fn<typeof fetch>());
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "@cf/meta/llama-3.1-8b-instruct", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("model is unavailable");
  });

  it("streams Cloudflare Workers AI chat completions with model in request body", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(eventStream([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, fetchMock);
    const events = [];
    for await (const event of adapter.streamChat({ modelId: "@cf/zai-org/glm-4.7-flash", messages: [{ role: "user", content: "Hi" }] })) events.push(event);
    expect(events).toEqual([{ type: "text_delta", text: "Hello" }, { type: "usage", inputTokens: 3, outputTokens: 2, totalTokens: 5 }, { type: "finish", reason: "stop" }]);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.model).toBe("@cf/zai-org/glm-4.7-flash");
    expect(body.stream).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1/chat/completions");
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer synthetic-key" });
  });

  it("surfaces Cloudflare Workers AI authentication errors", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider details", { status: 401 }));
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, fetchMock);
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "@cf/zai-org/glm-4.7-flash", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Cloudflare Workers AI request failed (HTTP 401)");
  });

  it("surfaces Cloudflare Workers AI rate limit errors", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider details", { status: 429 }));
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, fetchMock);
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "@cf/zai-org/glm-4.7-flash", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Cloudflare Workers AI request failed (HTTP 429)");
  });

  it("rejects empty Cloudflare streams without reporting success", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(eventStream(["data: [DONE]\n\n"]));
    const adapter = new CloudflareWorkersAIProvider("synthetic-key", "0123456789abcdef0123456789abcdef", undefined, fetchMock);
    await expect(async () => {
      for await (const _event of adapter.streamChat({ modelId: "@cf/zai-org/glm-4.7-flash", messages: [{ role: "user", content: "Hi" }] })) { /* consume */ }
    }).rejects.toThrow("Cloudflare Workers AI returned no text content");
  });

  it("uses BKP Auto default model that is available when credentials are configured", async () => {
    const registry = createDefaultProviderRegistry({
      CLOUDFLARE_API_TOKEN: "synthetic-key",
      CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    });
    const catalog = await registry.listCatalog();
    const entry = catalog.find((e) => e.provider.id === "cloudflare-workers-ai");
    const defaultModel = entry?.provider.defaultModelId;
    expect(defaultModel).toBe("@cf/zai-org/glm-4.7-flash");
    expect(entry?.models.find((m) => m.id === defaultModel)?.availability).toMatchObject({ available: true });
  });
});
