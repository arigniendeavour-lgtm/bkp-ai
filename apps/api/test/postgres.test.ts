import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { createDefaultProviderRegistry } from "@bkp-ai/providers";
import { buildServer } from "../src/app.js";
import { connectPostgresStore } from "../src/store/postgres-store.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgresDescribe = databaseUrl ? describe : describe.skip;

postgresDescribe("PostgreSQL-backed chat API", () => {
  let connectionClose: (() => Promise<void>) | undefined;
  let cleanupClient: ReturnType<typeof postgres> | undefined;
  let app: Awaited<ReturnType<typeof buildServer>> | undefined;
  let conversationId: string | undefined;

  beforeAll(async () => {
    if (!databaseUrl) {
      return;
    }

    cleanupClient = postgres(databaseUrl);
    const connection = await connectPostgresStore(databaseUrl);
    connectionClose = connection.close;
    app = await buildServer({
      store: connection.store,
      providers: createDefaultProviderRegistry(),
      logger: false,
    });
  });

  afterAll(async () => {
    if (conversationId && cleanupClient) {
      await cleanupClient`
        DELETE FROM conversations WHERE id = ${conversationId}::uuid
      `;
    }
    await app?.close();
    await connectionClose?.();
    await cleanupClient?.end();
  });

  it("persists a streamed conversation across history reads", async () => {
    if (!app) {
      throw new Error("PostgreSQL test server was not initialized");
    }

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      payload: {},
    });
    conversationId = created.json().conversation.id as string;
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversationId}/messages`,
      payload: { content: "database round trip", providerId: "mock" },
    });
    const history = await app.inject(
      `/api/v1/conversations/${conversationId}/messages`,
    );
    const streamEvents = response.body
      .trim()
      .split("\n\n")
      .map((frame) => JSON.parse(frame.slice("data: ".length)));
    const doneEvent = streamEvents.find(
      (event: { type: string }) => event.type === "done",
    ) as { message: { id: string } } | undefined;
    const historyBody = history.json();

    expect(created.statusCode).toBe(201);
    expect(response.statusCode).toBe(200);
    expect(historyBody.messages).toMatchObject([
      { role: "user", content: "database round trip" },
      {
        role: "assistant",
        content: "Mock AI response: database round trip",
        providerId: "mock",
        modelId: "mock-echo",
      },
    ]);
    expect(doneEvent?.message.id).toBe(historyBody.messages[1].id);
  });
});
