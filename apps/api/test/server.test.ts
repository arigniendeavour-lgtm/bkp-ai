import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { ProviderRegistry } from "@bkp-ai/ai-core";
import type { ProviderAdapter } from "@bkp-ai/ai-core";
import type { ModelDescriptor, ProviderDescriptor } from "@bkp-ai/shared";
import { MockProvider } from "@bkp-ai/providers";
import { MemoryConversationStore } from "../src/store/memory-store.js";

const servers: Array<Awaited<ReturnType<typeof buildServer>>> = [];

async function createTestServer() {
  const app = await buildServer({
    store: new MemoryConversationStore(),
    providers: new ProviderRegistry().register(new MockProvider(0)),
    logger: false,
  });
  servers.push(app);
  return app;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe("BKP AI API", () => {
  it("lists registered providers and their models", async () => {
    const app = await createTestServer();
    const response = await app.inject("/api/v1/providers");

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      providers: [
        {
          provider: { id: "mock", kind: "mock" },
          models: [{ id: "mock-echo", providerId: "mock" }],
        },
      ],
    });
  });

  it("exposes a newly registered gateway through the common catalog", async () => {
    const descriptor: ProviderDescriptor = {
      id: "sample-gateway",
      displayName: "Sample Gateway",
      kind: "gateway",
      description: "Test-only gateway adapter",
      defaultModelId: "vendor/sample-model",
      capabilities: { streaming: true },
    };
    const model: ModelDescriptor = {
      id: descriptor.defaultModelId,
      providerId: descriptor.id,
      displayName: "Sample Model",
      capabilities: { streaming: true, tools: true },
    };
    const adapter: ProviderAdapter = {
      descriptor,
      listModels: async () => [model],
      async *streamChat() {
        yield { type: "finish", reason: "stop" };
      },
    };
    const app = await buildServer({
      store: new MemoryConversationStore(),
      providers: new ProviderRegistry()
        .register(new MockProvider(0))
        .register(adapter),
      logger: false,
    });
    servers.push(app);

    const response = await app.inject("/api/v1/providers");
    const catalog = response.json().providers;

    expect(catalog).toHaveLength(2);
    expect(catalog[1]).toMatchObject({
      provider: { id: "sample-gateway", kind: "gateway" },
      models: [
        {
          id: "vendor/sample-model",
          providerId: "sample-gateway",
          capabilities: { tools: true },
        },
      ],
    });
  });

  it("creates a conversation and streams a persisted mock response", async () => {
    const app = await createTestServer();
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      payload: {},
    });
    const { conversation } = created.json();

    expect(created.statusCode).toBe(201);
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      payload: { content: "Hello BKP", providerId: "mock" },
    });
    const events = response.body
      .trim()
      .split("\n\n")
      .map((chunk) => JSON.parse(chunk.slice("data: ".length)));

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(events.filter((event) => event.type === "delta").length).toBeGreaterThan(1);
    expect(events.at(-1)).toMatchObject({
      type: "done",
      message: {
        role: "assistant",
        content: "Mock AI response: Hello BKP",
        providerId: "mock",
        modelId: "mock-echo",
      },
    });

    const history = await app.inject(
      `/api/v1/conversations/${conversation.id}/messages`,
    );
    expect(history.json().messages.map((message: { role: string }) => message.role))
      .toEqual(["user", "assistant"]);
  });

  it("rejects malformed, oversized, and unavailable-provider requests", async () => {
    const app = await createTestServer();
    const { conversation } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/conversations",
        payload: {},
      })
    ).json();

    const invalidMessage = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      payload: { content: "  ", providerId: "mock" },
    });
    const oversizedMessage = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      payload: { content: "x".repeat(12_001), providerId: "mock" },
    });
    const unavailableProvider = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      payload: { content: "Hello", providerId: "not-registered" },
    });

    expect(invalidMessage.statusCode).toBe(400);
    expect(oversizedMessage.statusCode).toBe(400);
    expect(unavailableProvider.statusCode).toBe(400);
  });

  it("returns not found for missing conversations", async () => {
    const app = await createTestServer();
    const response = await app.inject(
      "/api/v1/conversations/00000000-0000-4000-8000-000000000000/messages",
    );

    expect(response.statusCode).toBe(404);
  });
});
