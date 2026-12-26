import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { createDefaultProviderRegistry } from "@bkp-ai/providers";
import { buildServer } from "../src/app.js";
import { connectPostgresStore } from "../src/store/postgres-store.js";
import type { ConversationStore } from "../src/store/conversation-store.js";
import { randomUUID } from "node:crypto";
import { hashSessionToken, newSessionToken } from "../src/auth.js";
import { ProviderRegistry } from "@bkp-ai/ai-core";
import type { ProviderAdapter } from "@bkp-ai/ai-core";
import type { ModelDescriptor, ProviderDescriptor } from "@bkp-ai/shared";
import { requireIsolatedTestDatabaseUrl } from "../src/db/test-database-url.js";

function fakeCouncilAdapter(id: string, response: string): ProviderAdapter {
  const descriptor: ProviderDescriptor = { id, displayName: `Provider ${id}`, kind: "gateway", description: "PostgreSQL Council fixture", defaultModelId: `${id}-model`, capabilities: { streaming: true } };
  const model: ModelDescriptor = { id: `${id}-model`, providerId: id, displayName: `Model ${id}`, capabilities: { streaming: true } };
  return { descriptor, listModels: async () => [model], async *streamChat() { yield { type: "text_delta", text: response }; yield { type: "usage", inputTokens: 11, outputTokens: 3, totalTokens: 14 }; } };
}

const databaseUrl = process.env.TEST_DATABASE_URL ? requireIsolatedTestDatabaseUrl(process.env.TEST_DATABASE_URL) : undefined;
const postgresDescribe = databaseUrl ? describe : describe.skip;

postgresDescribe("PostgreSQL-backed chat API", () => {
  let connectionClose: (() => Promise<void>) | undefined;
  let cleanupClient: ReturnType<typeof postgres> | undefined;
  let app: Awaited<ReturnType<typeof buildServer>> | undefined;
  let store: ConversationStore | undefined;
  let conversationId: string | undefined;
  let projectId: string | undefined;
  let userId: string | undefined;
  let otherUserId: string | undefined;
  let sessionCookie: string | undefined;
  let otherSessionCookie: string | undefined;
  const authEmailLinks = new Map<string, string>();
  const extraAuthEmails: string[] = [];

  async function registerVerifiedSession(email: string): Promise<{ userId: string; cookie: string }> {
    if (!app) throw new Error("PostgreSQL test server was not initialized");
    const registered = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, password: "postgres integration password" } });
    if (registered.statusCode !== 201) throw new Error(`PostgreSQL registration failed: ${registered.statusCode}`);
    const link = authEmailLinks.get(`email_verification:${email}`);
    const token = link?.match(/[?&]token=([^&#]+)/)?.[1];
    if (!token) throw new Error("PostgreSQL test email verification token was not captured");
    const verified = await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: decodeURIComponent(token) } });
    if (verified.statusCode !== 200) throw new Error("PostgreSQL test account verification failed");
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "postgres integration password" } });
    const setCookie = login.headers["set-cookie"];
    const cookie = typeof setCookie === "string" ? setCookie.split(";")[0] : "";
    if (login.statusCode !== 200 || !cookie) throw new Error("PostgreSQL test account login failed");
    return { userId: registered.json().user.id as string, cookie };
  }

  beforeAll(async () => {
    if (!databaseUrl) {
      return;
    }

    cleanupClient = postgres(databaseUrl);
    const connection = await connectPostgresStore(databaseUrl);
    connectionClose = connection.close;
    store = connection.store;
    app = await buildServer({
      store: connection.store,
      providers: createDefaultProviderRegistry()
        .register(fakeCouncilAdapter("pg-council-a", "Independent analysis A"))
        .register(fakeCouncilAdapter("pg-council-b", "Independent analysis B"))
        .register(fakeCouncilAdapter("pg-council-synth", "Persisted synthesis")),
      emailSender: { send: async ({ to, subject, text }) => {
        const purpose = subject.includes("Verify") ? "email_verification" : "password_reset";
        authEmailLinks.set(`${purpose}:${to}`, text.match(/https?:\/\/[^\s]+/)?.[0] ?? "");
      } },
      logger: false,
    });
    const primary = await registerVerifiedSession(`postgres-${randomUUID()}@example.com`);
    userId = primary.userId;
    sessionCookie = primary.cookie;
    const other = await registerVerifiedSession(`postgres-other-${randomUUID()}@example.com`);
    otherUserId = other.userId;
    otherSessionCookie = other.cookie;
  });

  afterAll(async () => {
    if (conversationId && cleanupClient) {
      await cleanupClient`
        DELETE FROM conversations WHERE id = ${conversationId}::uuid
      `;
    }
    if (userId && cleanupClient) {
      await cleanupClient`DELETE FROM users WHERE id = ${userId}::uuid`;
    }
    if (otherUserId && cleanupClient) {
      await cleanupClient`DELETE FROM users WHERE id = ${otherUserId}::uuid`;
    }
    for (const email of extraAuthEmails) if (cleanupClient) await cleanupClient`DELETE FROM users WHERE email = ${email}`;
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
      headers: { cookie: sessionCookie },
      payload: {},
    });
    conversationId = created.json().conversation.id as string;
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversationId}/messages`,
      headers: { cookie: sessionCookie },
      payload: { content: "database round trip", providerId: "mock" },
    });
    const history = await app.inject(
      { url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: sessionCookie } },
    );
    const otherUserHistory = await app.inject(
      { url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: otherSessionCookie } },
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
    expect(otherUserHistory.statusCode).toBe(404);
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

  it("persists verification, reset-token consumption, and password reset session invalidation", async () => {
    if (!app || !databaseUrl || !sessionCookie) throw new Error("PostgreSQL auth fixture was not initialized");
    const email = `postgres-auth-${randomUUID()}@example.com`;
    extraAuthEmails.push(email);
    const oldPassword = "postgres old password phrase";
    const newPassword = "postgres replacement password phrase";
    const registered = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, password: oldPassword } });
    expect(registered.statusCode).toBe(201);
    const verificationLink = authEmailLinks.get(`email_verification:${email}`) ?? "";
    const verificationToken = verificationLink.match(/[?&]token=([^&#]+)/)?.[1];
    expect(verificationToken).toBeTruthy();
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: oldPassword } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: decodeURIComponent(verificationToken!) } })).statusCode).toBe(200);
    const firstLogin = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: oldPassword } });
    const secondLogin = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: oldPassword } });
    const firstCookie = String(firstLogin.headers["set-cookie"]).split(";")[0];
    const secondCookie = String(secondLogin.headers["set-cookie"]).split(";")[0];
    expect(firstLogin.statusCode).toBe(200);
    expect(secondLogin.statusCode).toBe(200);

    expect((await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email } })).statusCode).toBe(200);
    const resetLink = authEmailLinks.get(`password_reset:${email}`) ?? "";
    const resetToken = resetLink.match(/[?&]token=([^&#]+)/)?.[1];
    expect(resetToken).toBeTruthy();
    const reset = await app.inject({ method: "POST", url: "/api/v1/auth/password/reset", payload: { token: decodeURIComponent(resetToken!), password: newPassword } });
    expect(reset.statusCode).toBe(200);
    expect((await app.inject({ url: "/api/v1/projects", headers: { cookie: firstCookie } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/projects", headers: { cookie: secondCookie } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/password/reset", payload: { token: decodeURIComponent(resetToken!), password: oldPassword } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: oldPassword } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: newPassword } })).statusCode).toBe(200);

    const secondConnection = await connectPostgresStore(databaseUrl);
    try {
      const persistedUser = await secondConnection.store.findUserByEmail(email);
      expect(persistedUser).toMatchObject({ email, emailVerified: true });
      expect(await secondConnection.store.getSessionUser(hashSessionToken(firstCookie.slice("bkp_session=".length)))).toBeUndefined();
      expect(await secondConnection.store.getSessionUser(hashSessionToken(secondCookie.slice("bkp_session=".length)))).toBeUndefined();
    } finally {
      await secondConnection.close();
    }
  });

  it("selects a valid session when stale and valid cookies are sent together", async () => {
    if (!app || !store || !userId || !sessionCookie || !otherSessionCookie || !databaseUrl) {
      throw new Error("PostgreSQL auth fixture was not initialized");
    }
    const expiredToken = newSessionToken();
    await store.createSession(userId, hashSessionToken(expiredToken), new Date(Date.now() - 1000));
    const staleOnly = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: `bkp_session=${expiredToken}` } });
    expect(staleOnly.statusCode).toBe(401);
    const validToken = sessionCookie.slice("bkp_session=".length);
    const recovered = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: `bkp_session=${expiredToken}; bkp_session=${validToken}` } });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({ user: { id: userId } });
    const otherMe = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: otherSessionCookie } });
    expect(otherMe.statusCode).toBe(200);
    expect(otherMe.json()).toMatchObject({ user: { id: otherUserId } });
  });

  it("persists owned project memory and continuity across independent store connections", async () => {
    if (!app || !userId || !sessionCookie || !otherSessionCookie || !databaseUrl) {
      throw new Error("PostgreSQL test server was not initialized");
    }

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/projects",
      headers: { cookie: sessionCookie },
      payload: { name: "Persistent project", description: "PostgreSQL integration" },
    });
    projectId = created.json().project.id as string;
    const project = created.json().project;
    const memoryResponse = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/memories`,
      headers: { cookie: sessionCookie },
      payload: { content: "Remember the verified release criteria", source: "integration test" },
    });
    const memoryId = memoryResponse.json().memory.id as string;
    const sourceConversation = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      headers: { cookie: sessionCookie },
      payload: { projectId },
    });
    const sourceConversationId = sourceConversation.json().conversation.id as string;
    const decisionResponse = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${projectId}/decisions`,
      headers: { cookie: sessionCookie },
      payload: {
        statement: "Select the release window",
        context: "QA coverage is required before launch.",
        options: ["April", "May"],
        selectedOption: "May",
        reasoning: "May leaves more test time.",
        assumptions: "The vendor handoff arrives in April.",
        risks: "A late handoff may delay launch.",
        expectedConsequences: "The support team gets two weeks to prepare.",
        expectedReviewAt: "2027-04-01T12:00:00.000Z",
        sourceConversationId,
        evidenceMemoryIds: [memoryId],
      },
    });
    const decisionId = decisionResponse.json().decision.id as string;
    const statusResponse = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${projectId}/memories/${memoryId}/status`,
      headers: { cookie: sessionCookie },
      payload: { status: "rejected" },
    });
    const continuityResponse = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${projectId}/continuity`,
      headers: { cookie: sessionCookie },
      payload: { content: "Next, confirm the release criteria", sourceConversationId },
    });

    const otherRead = await app.inject({ url: `/api/v1/projects/${projectId}/continuity`, headers: { cookie: otherSessionCookie } });
    const otherSnapshotRead = await app.inject({ url: `/api/v1/projects/${projectId}/continuity/snapshots`, headers: { cookie: otherSessionCookie } });
    const otherProjectList = await app.inject({ url: "/api/v1/projects", headers: { cookie: otherSessionCookie } });
    const otherMemoryRead = await app.inject({ url: `/api/v1/projects/${projectId}/memories`, headers: { cookie: otherSessionCookie } });
    const otherMemoryUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/projects/${projectId}/memories/${memoryId}`,
      headers: { cookie: otherSessionCookie },
      payload: { content: "Unauthorized overwrite" },
    });
    const otherMemoryStatusUpdate = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${projectId}/memories/${memoryId}/status`,
      headers: { cookie: otherSessionCookie },
      payload: { status: "confirmed" },
    });
    const otherMemoryDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/projects/${projectId}/memories/${memoryId}`,
      headers: { cookie: otherSessionCookie },
    });
    const otherDecisionList = await app.inject({ url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: otherSessionCookie } });
    const otherDecisionStatus = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${projectId}/decisions/${decisionId}/status`,
      headers: { cookie: otherSessionCookie },
      payload: { status: "approved" },
    });
    const otherWrite = await app.inject({
      method: "PUT",
      url: `/api/v1/projects/${projectId}/continuity`,
      headers: { cookie: otherSessionCookie },
      payload: { content: "Unauthorized overwrite" },
    });

    const secondConnection = await connectPostgresStore(databaseUrl);
    let resumedApp: Awaited<ReturnType<typeof buildServer>> | undefined;
    try {
      const persistedProject = await secondConnection.store.getProject(projectId, userId);
      const persistedMemories = await secondConnection.store.listProjectMemories(projectId, userId);
      const persistedContinuity = await secondConnection.store.getProjectContinuity(projectId, userId);
      const persistedDecisions = await secondConnection.store.listDecisions(projectId, userId);
      resumedApp = await buildServer({ store: secondConnection.store, providers: createDefaultProviderRegistry(), logger: false });
      const resumedProjects = await resumedApp.inject({ url: "/api/v1/projects", headers: { cookie: sessionCookie } });
      const resumedMemories = await resumedApp.inject({ url: `/api/v1/projects/${projectId}/memories`, headers: { cookie: sessionCookie } });
      const resumedContinuity = await resumedApp.inject({ url: `/api/v1/projects/${projectId}/continuity`, headers: { cookie: sessionCookie } });
      const resumedContinuitySnapshots = await resumedApp.inject({ url: `/api/v1/projects/${projectId}/continuity/snapshots`, headers: { cookie: sessionCookie } });
      const resumedDecisions = await resumedApp.inject({ url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: sessionCookie } });
      expect(created.statusCode).toBe(201);
      expect(memoryResponse.statusCode).toBe(201);
      expect(statusResponse.json().memory.status).toBe("rejected");
      expect(continuityResponse.json().continuity.version).toBe(2);
      expect(otherRead.statusCode).toBe(404);
      expect(otherSnapshotRead.statusCode).toBe(404);
      expect(otherProjectList.json().projects).toEqual([]);
      expect(otherMemoryRead.statusCode).toBe(404);
      expect(otherMemoryUpdate.statusCode).toBe(404);
      expect(otherMemoryStatusUpdate.statusCode).toBe(404);
      expect(otherMemoryDelete.statusCode).toBe(404);
      expect(otherDecisionList.statusCode).toBe(404);
      expect(otherDecisionStatus.statusCode).toBe(404);
      expect(otherWrite.statusCode).toBe(404);
      expect(persistedProject).toMatchObject({ id: project.id, name: "Persistent project" });
      expect(persistedMemories).toMatchObject([{ content: "Remember the verified release criteria", source: "integration test", status: "rejected", sources: [{ type: "user_entry", label: "integration test" }], events: [{ type: "created", status: "confirmed" }, { type: "rejected", status: "rejected" }] }]);
      expect(persistedContinuity).toMatchObject({ content: "Next, confirm the release criteria", version: 2 });
      expect(decisionResponse.statusCode).toBe(201);
      expect(persistedDecisions).toMatchObject([{ id: decisionId, statement: "Select the release window", status: "proposed", selectedOption: "May", options: [{ text: "April", selected: false }, { text: "May", selected: true }], evidence: [{ type: "conversation", sourceId: sourceConversationId }, { type: "memory", sourceId: memoryId }], events: [{ type: "created", status: "proposed" }] }]);
      expect(resumedProjects.json().projects).toContainEqual(expect.objectContaining({ id: projectId, name: "Persistent project" }));
      expect(resumedMemories.json().memories).toMatchObject([{ content: "Remember the verified release criteria", source: "integration test", status: "rejected", events: [{ type: "created" }, { type: "rejected" }] }]);
      expect(resumedDecisions.json().decisions).toMatchObject([{ id: decisionId, statement: "Select the release window", status: "proposed" }]);
      const approvedDecision = await resumedApp.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/decisions/${decisionId}/status`, headers: { cookie: sessionCookie }, payload: { status: "approved" } });
      expect(approvedDecision.json().decision.events.map((event: { type: string }) => event.type)).toEqual(["created", "status_changed"]);
      const recordedOutcome = await resumedApp.inject({ method: "POST", url: `/api/v1/projects/${projectId}/decisions/${decisionId}/outcomes`, headers: { cookie: sessionCookie }, payload: { result: "Released in May.", reviewNotes: "Testing completed before launch." } });
      expect(recordedOutcome.statusCode).toBe(201);
      expect((await resumedApp.inject({ url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: sessionCookie } })).json().decisions[0]).toMatchObject({ status: "approved", outcomes: [{ result: "Released in May.", reviewNotes: "Testing completed before launch." }], events: [{ type: "created" }, { type: "status_changed" }, { type: "outcome_recorded" }] });
      const confirmedAgain = await resumedApp.inject({
        method: "PUT",
        url: `/api/v1/projects/${projectId}/memories/${memoryId}/status`,
        headers: { cookie: sessionCookie },
        payload: { status: "confirmed" },
      });
      expect(confirmedAgain.json().memory.events.map((event: { type: string }) => event.type)).toEqual(["created", "rejected", "confirmed"]);
      expect((await resumedApp.inject({ method: "DELETE", url: `/api/v1/projects/${projectId}/memories/${memoryId}`, headers: { cookie: sessionCookie } })).statusCode).toBe(204);
      expect((await resumedApp.inject({ url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: sessionCookie } })).json().decisions[0].evidence).toContainEqual(expect.objectContaining({ type: "memory", sourceId: null }));
      expect(await secondConnection.store.listProjectMemories(projectId, userId)).toEqual([]);
      expect(resumedContinuity.json().continuity).toMatchObject({ content: "Next, confirm the release criteria", version: 2 });
      expect(resumedContinuitySnapshots.json().snapshots).toContainEqual(expect.objectContaining({ version: 2, content: "Next, confirm the release criteria", sourceConversationId }));
    } finally {
      await resumedApp?.close();
      await secondConnection.close();
    }
  });

  it("persists Council contributions and synthesis across connections and scopes lists to the owner", async () => {
    if (!app || !databaseUrl || !sessionCookie || !otherSessionCookie) throw new Error("PostgreSQL Council fixture was not initialized");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/council/runs",
      headers: { cookie: sessionCookie },
      payload: {
        question: "Compare two approaches",
        externalSharingConsent: true,
        participants: [
          { providerId: "pg-council-a", modelId: "pg-council-a-model" },
          { providerId: "pg-council-b", modelId: "pg-council-b-model" },
        ],
        synthesis: { providerId: "pg-council-synth", modelId: "pg-council-synth-model" },
      },
    });
    expect(created.statusCode).toBe(201);
    const secondConnection = await connectPostgresStore(databaseUrl);
    const secondApp = await buildServer({ store: secondConnection.store, providers: new ProviderRegistry(), logger: false });
    try {
      const persisted = await secondApp.inject({ url: "/api/v1/council/runs", headers: { cookie: sessionCookie } });
      const hidden = await secondApp.inject({ url: "/api/v1/council/runs", headers: { cookie: otherSessionCookie } });
      expect(persisted.statusCode).toBe(200);
      expect(persisted.json().runs).toHaveLength(1);
      expect(persisted.json().runs[0]).toMatchObject({ status: "completed", synthesis: "Persisted synthesis", synthesisUsage: { inputTokens: 11, outputTokens: 3, totalTokens: 14 }, contributions: [{ response: "Independent analysis A", usage: { inputTokens: 11, outputTokens: 3, totalTokens: 14 } }, { response: "Independent analysis B", usage: { inputTokens: 11, outputTokens: 3, totalTokens: 14 } }] });
      expect(hidden.json().runs).toEqual([]);
    } finally {
      await secondApp.close();
      await secondConnection.close();
    }
  });

  it("persists sourced graph entities and relationships across connections and scopes project reads", async () => {
    if (!app || !databaseUrl || !sessionCookie || !otherSessionCookie) throw new Error("PostgreSQL graph fixture was not initialized");
    const projectResponse = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: sessionCookie }, payload: { name: "Graph persistence project" } });
    const testProjectId = projectResponse.json().project.id as string;
    const first = await app.inject({ method: "POST", url: `/api/v1/projects/${testProjectId}/graph/entities`, headers: { cookie: sessionCookie }, payload: { name: "Service A", entityType: "service", description: "Primary service", source: "Integration test" } });
    const second = await app.inject({ method: "POST", url: `/api/v1/projects/${testProjectId}/graph/entities`, headers: { cookie: sessionCookie }, payload: { name: "Database B", entityType: "database", description: "Stores records", source: "Integration test" } });
    const relationship = await app.inject({ method: "POST", url: `/api/v1/projects/${testProjectId}/graph/relationships`, headers: { cookie: sessionCookie }, payload: { fromEntityId: first.json().entity.id, toEntityId: second.json().entity.id, relationshipType: "writes to", description: "Persists application data", source: "Architecture document" } });
    expect(projectResponse.statusCode).toBe(201);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(relationship.statusCode).toBe(201);
    const secondConnection = await connectPostgresStore(databaseUrl);
    const secondApp = await buildServer({ store: secondConnection.store, providers: new ProviderRegistry(), logger: false });
    try {
      const persisted = await secondApp.inject({ url: `/api/v1/projects/${testProjectId}/graph`, headers: { cookie: sessionCookie } });
      const hidden = await secondApp.inject({ url: `/api/v1/projects/${testProjectId}/graph`, headers: { cookie: otherSessionCookie } });
      expect(persisted.statusCode).toBe(200);
      expect(persisted.json().entities).toHaveLength(2);
      expect(persisted.json().entities[0].source).toBe("Integration test");
      expect(persisted.json().relationships).toMatchObject([{ relationshipType: "writes to", source: "Architecture document" }]);
      expect(hidden.statusCode).toBe(404);
    } finally {
      await secondApp.close();
      await secondConnection.close();
    }
  });

  it("persists superseding decisions, reviewed context references and actual provider token usage", async () => {
    if (!app || !store || !databaseUrl || !sessionCookie || !otherSessionCookie || !userId) throw new Error("PostgreSQL continuity fixture was not initialized");
    const sent: Array<{ modelId: string; messages: Array<{ role: string; content: unknown }> }> = [];
    const contextProvider: ProviderAdapter = {
      descriptor: { id: "pg-context", displayName: "PostgreSQL context fixture", kind: "mock", description: "Persistence test only", defaultModelId: "pg-context-model", capabilities: { streaming: true } },
      listModels: async () => [{ id: "pg-context-model", providerId: "pg-context", displayName: "Context model", capabilities: { streaming: true } }],
      async *streamChat(request) {
        sent.push({ modelId: request.modelId, messages: request.messages });
        yield { type: "text_delta", text: "Persisted continuity response" };
        yield { type: "usage", inputTokens: 50, outputTokens: 10, totalTokens: 60 };
      },
    };
    const contextApp = await buildServer({ store, providers: new ProviderRegistry().register(contextProvider), logger: false });
    const project = (await contextApp.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: sessionCookie }, payload: { name: "Context persistence", description: "Preserve approved current state" } })).json().project;
    const memory = (await contextApp.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie: sessionCookie }, payload: { content: "Keep identifiers private", source: "Security review", status: "confirmed" } })).json().memory;
    const first = (await contextApp.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie: sessionCookie }, payload: { statement: "Use provider A for the first pilot", context: "Initial decision", options: ["A", "B"], selectedOption: "A", reasoning: "Pilot contract", assumptions: "A is available", risks: "A can be unavailable", expectedConsequences: "Pilot starts", expectedReviewAt: null, evidenceMemoryIds: [memory.id] } })).json().decision;
    await contextApp.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${first.id}/status`, headers: { cookie: sessionCookie }, payload: { status: "approved" } });
    const replacement = (await contextApp.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie: sessionCookie }, payload: { statement: "Use provider B for the pilot", context: "Updated availability review", options: ["A", "B"], selectedOption: "B", reasoning: "Owner approved the updated provider", assumptions: "B has capacity", risks: "Migration work", expectedConsequences: "Use current provider", expectedReviewAt: null, evidenceMemoryIds: [memory.id], supersedesDecisionId: first.id } })).json().decision;
    await contextApp.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${replacement.id}/status`, headers: { cookie: sessionCookie }, payload: { status: "approved" } });
    const conversation = (await contextApp.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: sessionCookie }, payload: { projectId: project.id } })).json().conversation;
    const preview = await contextApp.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: sessionCookie }, payload: { content: "Continue the pilot", providerId: "pg-context", modelId: "pg-context-model" } });
    const sentMessage = await contextApp.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie: sessionCookie }, payload: { content: "Continue the pilot", providerId: "pg-context", modelId: "pg-context-model", contextHash: preview.json().contextPreview.contextHash } });
    expect(sentMessage.statusCode).toBe(200);
    expect(sent[0]?.messages).toEqual(preview.json().contextPreview.messages);
    expect(sent[0]?.messages[0]?.content).toContain("Use provider B for the pilot");
    expect(sent[0]?.messages[0]?.content).not.toContain("Use provider A for the first pilot");
    const secondConnection = await connectPostgresStore(databaseUrl);
    const secondApp = await buildServer({ store: secondConnection.store, providers: new ProviderRegistry(), logger: false });
    try {
      const messages = await secondApp.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie: sessionCookie } });
      const hiddenPreview = await secondApp.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: otherSessionCookie }, payload: { content: "Inspect", providerId: "pg-context" } });
      expect(messages.json().messages.at(-1)).toMatchObject({ providerId: "pg-context", modelId: "pg-context-model", contextItemIds: expect.arrayContaining([`memory:${memory.id}`, `decision:${replacement.id}`]), usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 } });
      expect(hiddenPreview.statusCode).toBe(404);
    } finally {
      await secondApp.close();
      await secondConnection.close();
      await contextApp.close();
    }
  });
});
