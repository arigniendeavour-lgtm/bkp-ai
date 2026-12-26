import { afterEach, describe, expect, it } from "vitest";
import { ProviderRegistry } from "@bkp-ai/ai-core";
import type { ProviderAdapter } from "@bkp-ai/ai-core";
import type { ModelDescriptor, ProviderDescriptor, NormalizedMessage } from "@bkp-ai/shared";
import { buildServer } from "../src/app.js";
import { MemoryConversationStore } from "../src/store/memory-store.js";
import { createChatMessage } from "../src/store/conversation-store.js";
import type { EmailSender } from "../src/email.js";
import { continuityCases } from "./fixtures/continuity-cases.js";

const servers: Array<Awaited<ReturnType<typeof buildServer>>> = [];
const deliveredEmails: Array<{ to: string; subject: string; text: string }> = [];
const testEmailSender: EmailSender = { send: async (message) => { deliveredEmails.push(message); } };

async function createTestServer(options: Parameters<typeof buildServer>[0]) {
  return buildServer({ ...options, emailSender: testEmailSender });
}

function adapter(id: string, response: string, calls: Array<{ modelId: string; messages: NormalizedMessage[] }>): ProviderAdapter {
  const descriptor: ProviderDescriptor = { id, displayName: `POC ${id}`, kind: "gateway", description: "Deterministic POC fixture", defaultModelId: `${id}-model`, capabilities: { streaming: true } };
  const model: ModelDescriptor = { id: `${id}-model`, providerId: id, displayName: `POC model ${id}`, capabilities: { streaming: true } };
  return {
    descriptor,
    listModels: async () => [model],
    async *streamChat(request) {
      calls.push({ modelId: request.modelId, messages: request.messages });
      yield { type: "text_delta", text: response };
      yield { type: "finish", reason: "stop" };
    },
  };
}

async function register(app: Awaited<ReturnType<typeof buildServer>>, email: string): Promise<string> {
  const result = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, password: "poc integration password" } });
  if (result.statusCode !== 201) throw new Error(`POC account registration failed: ${result.statusCode}`);
  const message = [...deliveredEmails].reverse().find((item) => item.to === email && item.subject.includes("Verify"));
  const token = message?.text.match(/token=([^\s]+)/)?.[1];
  if (!token) throw new Error("POC verification message was not captured");
  await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: decodeURIComponent(token) } });
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "poc integration password" } });
  return String(login.headers["set-cookie"]).split(";")[0];
}

function streamDone(body: string): { providerId: string; modelId: string; content: string } | undefined {
  const frames = body.trim().split("\n\n").map((frame) => JSON.parse(frame.slice("data: ".length)) as { type: string; message?: { providerId: string; modelId: string; content: string } });
  return frames.find((event) => event.type === "done")?.message;
}

async function sendProjectMessage(app: Awaited<ReturnType<typeof buildServer>>, cookie: string, conversationId: string, content: string, providerId: string, modelId: string) {
  const preview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/context-preview`, headers: { cookie }, payload: { content, providerId, modelId } });
  const contextPreview = preview.json().contextPreview;
  return { preview, response: await app.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie }, payload: { content, providerId, modelId, contextHash: contextPreview.contextHash } }) };
}

afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())); });

describe("project-intelligence POC workflow", () => {
  it("retrieves only confirmed, sourced graph records through owner-reviewed context and handover", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const app = await createTestServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(adapter("graph-provider", "Graph response", calls)), logger: false });
    servers.push(app);
    const owner = await register(app, "graph-context-owner@example.com");
    const stranger = await register(app, "graph-context-stranger@example.com");
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "Graph retrieval" } })).json().project;
    const createEntity = async (name: string, source: string) => app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/graph/entities`, headers: { cookie: owner }, payload: { name, entityType: "system", description: `${name} details`, source } });
    const platform = (await createEntity("BKP platform", "Architecture record")).json().entity;
    const database = (await createEntity("Project database", "Persistence review")).json().entity;
    const withdrawn = (await createEntity("Withdrawn system", "Superseded notes")).json().entity;
    const currentEdge = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/graph/relationships`, headers: { cookie: owner }, payload: { fromEntityId: platform.id, toEntityId: database.id, relationshipType: "persists", description: "Stores confirmed project state", source: "Data model review" } });
    const staleEdge = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/graph/relationships`, headers: { cookie: owner }, payload: { fromEntityId: platform.id, toEntityId: withdrawn.id, relationshipType: "replaced by", description: "Old topology", source: "Superseded architecture" } });
    await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/graph/entities/${withdrawn.id}/status`, headers: { cookie: owner }, payload: { status: "rejected" } });
    const conversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId: project.id } })).json().conversation;
    const preview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: owner }, payload: { content: "Summarize the graph", providerId: "graph-provider", modelId: "graph-provider-model" } });
    const previewItems = preview.json().contextPreview.items as Array<{ id: string; source: string }>;
    expect(preview.statusCode).toBe(200);
    expect(previewItems.map((item) => item.id)).toContain(`graph-entity:${platform.id}`);
    expect(previewItems.map((item) => item.id)).toContain(`graph-entity:${database.id}`);
    expect(previewItems.map((item) => item.id)).toContain(`graph-relationship:${currentEdge.json().relationship.id}`);
    expect(previewItems.map((item) => item.id)).not.toContain(`graph-entity:${withdrawn.id}`);
    expect(previewItems.map((item) => item.id)).not.toContain(`graph-relationship:${staleEdge.json().relationship.id}`);
    expect(previewItems.find((item) => item.id === `graph-entity:${platform.id}`)?.source).toContain("Architecture record");

    await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie: owner }, payload: { content: "Summarize the graph", providerId: "graph-provider", modelId: "graph-provider-model", contextHash: preview.json().contextPreview.contextHash } });
    const providerContext = String(calls[0]?.messages[0]?.content);
    expect(providerContext).toContain("BKP platform");
    expect(providerContext).toContain("Project database");
    expect(providerContext).toContain("persists");
    expect(providerContext).not.toContain("Withdrawn system");
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/handover`, headers: { cookie: owner } })).json().markdown).toContain("Confirmed knowledge graph");
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/handover`, headers: { cookie: owner } })).json().markdown).not.toContain("Withdrawn system");
    expect((await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: stranger }, payload: { content: "Inspect", providerId: "graph-provider", modelId: "graph-provider-model" } })).statusCode).toBe(404);
  });

  it("connects owned project context, provider switching, decisions, graph and Council with isolation", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const providers = new ProviderRegistry()
      .register(adapter("poc-a", "Answer from A", calls))
      .register(adapter("poc-b", "Answer from B", calls))
      .register(adapter("poc-synthesis", "Council synthesis", calls));
    const app = await createTestServer({ store: new MemoryConversationStore(), providers, logger: false });
    servers.push(app);
    const owner = await register(app, "poc-owner@example.com");
    const stranger = await register(app, "poc-stranger@example.com");

    const projectResponse = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "POC project", description: "End-to-end workflow" } });
    const projectId = projectResponse.json().project.id as string;
    await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/memories`, headers: { cookie: owner }, payload: { content: "The deployment must remain in region north", source: "User kickoff notes" } });
    await app.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/continuity`, headers: { cookie: owner }, payload: { content: "Current milestone: validate provider switching" } });
    const conversationResponse = await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId } });
    const conversationId = conversationResponse.json().conversation.id as string;

    const { response: firstChat } = await sendProjectMessage(app, owner, conversationId, "What is the deployment constraint?", "poc-a", "poc-a-model");
    const firstAnswer = streamDone(firstChat.body);
    const projectPrompt = calls.find((call) => call.modelId === "poc-a-model")?.messages[0];
    const { response: secondChat } = await sendProjectMessage(app, owner, conversationId, "Give another view", "poc-b", "poc-b-model");
    const secondAnswer = streamDone(secondChat.body);

    const decision = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: owner }, payload: { statement: "Use region north for initial deployment", context: "User constraint", options: ["north", "south"], selectedOption: "north", reasoning: "Keeps the deployment within the required region", assumptions: "Region north capacity is available", risks: "Capacity may be limited", expectedConsequences: "Meets the deployment constraint", expectedReviewAt: null, evidenceMemoryIds: [] } });
    const entityA = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/entities`, headers: { cookie: owner }, payload: { name: "Deployment", entityType: "system", description: "Service rollout", source: "Project architecture" } });
    const entityB = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/entities`, headers: { cookie: owner }, payload: { name: "Region north", entityType: "location", description: "Required region", source: "User kickoff notes" } });
    const relationship = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/relationships`, headers: { cookie: owner }, payload: { fromEntityId: entityA.json().entity.id, toEntityId: entityB.json().entity.id, relationshipType: "deploys in", description: "Initial target", source: "Decision record" } });
    const council = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie: owner }, payload: { question: "Compare deployment approaches", externalSharingConsent: true, participants: [{ providerId: "poc-a", modelId: "poc-a-model" }, { providerId: "poc-b", modelId: "poc-b-model" }], synthesis: { providerId: "poc-synthesis", modelId: "poc-synthesis-model" } } });

    const strangerConversation = await app.inject({ url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: stranger } });
    const strangerProject = await app.inject({ url: `/api/v1/projects/${projectId}/graph`, headers: { cookie: stranger } });
    const history = await app.inject({ url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: owner } });
    expect(projectResponse.statusCode).toBe(201);
    expect(firstAnswer).toMatchObject({ providerId: "poc-a", modelId: "poc-a-model", content: "Answer from A" });
    expect(secondAnswer).toMatchObject({ providerId: "poc-b", modelId: "poc-b-model", content: "Answer from B" });
    expect(projectPrompt?.content).toContain("The deployment must remain in region north");
    expect(history.json().messages.map((message: { providerId: string | null }) => message.providerId)).toEqual([null, "poc-a", null, "poc-b"]);
    expect(decision.statusCode).toBe(201);
    expect(relationship.statusCode).toBe(201);
    expect(council.json().run).toMatchObject({ status: "completed", synthesis: "Council synthesis", contributions: [{ status: "completed" }, { status: "completed" }] });
    expect(strangerConversation.statusCode).toBe(404);
    expect(strangerProject.statusCode).toBe(404);
  });

  it("continues current project state across A → B → A with exact previews and deleted-memory exclusion", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const providers = new ProviderRegistry().register(adapter("provider-a", "A continuation", calls)).register(adapter("provider-b", "B continuation", calls));
    const app = await createTestServer({ store: new MemoryConversationStore(), providers, logger: false });
    servers.push(app);
    const owner = await register(app, "continuity-owner@example.com");
    const stranger = await register(app, "continuity-stranger@example.com");
    const projectResult = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "Continuity proof", description: "Objective: deliver a secure pilot in region north." } });
    const projectId = projectResult.json().project.id as string;
    const memory = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/memories`, headers: { cookie: owner }, payload: { content: "The pilot must not store personal identifiers.", source: "Security review" } });
    await app.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/continuity`, headers: { cookie: owner }, payload: { content: "Progress: API vertical slice verified. Next: validate provider handover." } });
    const decisionPayload = { statement: "Use region north for the pilot", context: "Initial deployment plan", options: ["north", "south"], selectedOption: "north", reasoning: "The pilot objective requires region north.", assumptions: "Capacity remains available.", risks: "Regional capacity may tighten.", expectedConsequences: "Pilot meets location constraint.", expectedReviewAt: null, evidenceMemoryIds: [memory.json().memory.id] };
    const oldDecision = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: owner }, payload: decisionPayload });
    const oldDecisionId = oldDecision.json().decision.id as string;
    await app.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/decisions/${oldDecisionId}/status`, headers: { cookie: owner }, payload: { status: "approved" } });

    const conversationA = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId } })).json().conversation;
    const first = await sendProjectMessage(app, owner, conversationA.id, "Start the pilot plan.", "provider-a", "provider-a-model");
    expect(first.preview.statusCode).toBe(200);
    const firstProviderMessages = calls.find((call) => call.modelId === "provider-a-model")?.messages;
    expect(firstProviderMessages).toEqual(first.preview.json().contextPreview.messages);
    expect(firstProviderMessages?.[0]).toMatchObject({ role: "system", content: expect.stringContaining("Use region north for the pilot") });

    const second = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: owner }, payload: { ...decisionPayload, statement: "Use region central for the pilot", selectedOption: "central", options: ["central", "north"], reasoning: "Updated infrastructure approval selected region central.", supersedesDecisionId: oldDecisionId } });
    const newDecisionId = second.json().decision.id as string;
    expect(second.json().decision.supersedesDecisionId).toBe(oldDecisionId);
    expect((await app.inject({ url: `/api/v1/projects/${projectId}/decisions`, headers: { cookie: owner } })).json().decisions.find((decision: { id: string }) => decision.id === oldDecisionId).status).toBe("superseded");
    await app.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/decisions/${newDecisionId}/status`, headers: { cookie: owner }, payload: { status: "approved" } });

    const conversationB = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId } })).json().conversation;
    const secondProvider = await sendProjectMessage(app, owner, conversationB.id, "Continue from the current project state.", "provider-b", "provider-b-model");
    expect(secondProvider.preview.statusCode).toBe(200);
    const providerBMessages = calls.find((call) => call.modelId === "provider-b-model")?.messages ?? [];
    const providerBSystem = String(providerBMessages[0]?.content);
    expect(providerBSystem).toContain("Use region central for the pilot");
    expect(providerBSystem).not.toContain("Use region north for the pilot");
    expect(providerBSystem).not.toContain("Start the pilot plan.");
    expect(providerBSystem).toContain("The pilot must not store personal identifiers.");

    await app.inject({ method: "DELETE", url: `/api/v1/projects/${projectId}/memories/${memory.json().memory.id}`, headers: { cookie: owner } });
    const conversationAAgain = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId } })).json().conversation;
    const third = await sendProjectMessage(app, owner, conversationAAgain.id, "Continue with the approved deployment.", "provider-a", "provider-a-model");
    expect(third.preview.json().contextPreview.items.some((item: { id: string }) => item.id === `memory:${memory.json().memory.id}`)).toBe(false);
    const finalMessages = calls.filter((call) => call.modelId === "provider-a-model").at(-1)?.messages ?? [];
    expect(String(finalMessages[0]?.content)).toContain("Use region central for the pilot");
    expect(String(finalMessages[0]?.content)).not.toContain("Use region north for the pilot");
    expect(String(finalMessages[0]?.content)).not.toContain("The pilot must not store personal identifiers.");

    const hiddenPreview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversationAAgain.id}/context-preview`, headers: { cookie: stranger }, payload: { content: "Try to inspect", providerId: "provider-a", modelId: "provider-a-model" } });
    const hiddenHandover = await app.inject({ url: `/api/v1/projects/${projectId}/handover`, headers: { cookie: stranger } });
    expect(hiddenPreview.statusCode).toBe(404);
    expect(hiddenHandover.statusCode).toBe(404);

    const handover = await app.inject({ url: `/api/v1/projects/${projectId}/handover`, headers: { cookie: owner } });
    expect(handover.statusCode).toBe(200);
    expect(handover.json().markdown).toContain("Objective: deliver a secure pilot in region north.");
    expect(handover.json().markdown).toContain("Use region central for the pilot");
    expect(handover.json().markdown).not.toContain("Use region north for the pilot");
    expect(handover.json().markdown).not.toContain("The pilot must not store personal identifiers.");
    const persistedResponse = (await app.inject({ url: `/api/v1/conversations/${conversationAAgain.id}/messages`, headers: { cookie: owner } })).json().messages.at(-1);
    expect(persistedResponse.contextItemIds).toContain(`decision:${newDecisionId}`);
    expect(persistedResponse.contextItemIds).not.toContain(`memory:${memory.json().memory.id}`);
  });

  it("rejects a context preview if state changes before the provider send", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const providers = new ProviderRegistry().register(adapter("provider-a", "No stale send", calls));
    const app = await createTestServer({ store: new MemoryConversationStore(), providers, logger: false });
    servers.push(app);
    const owner = await register(app, "stale-preview@example.com");
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "Preview freshness" } })).json().project;
    const memory = (await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie: owner }, payload: { content: "Initial state", source: "Test" } })).json().memory;
    const conversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId: project.id } })).json().conversation;
    const preview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: owner }, payload: { content: "Send only current context", providerId: "provider-a", modelId: "provider-a-model" } });
    await app.inject({ method: "PATCH", url: `/api/v1/projects/${project.id}/memories/${memory.id}`, headers: { cookie: owner }, payload: { content: "Changed after preview" } });
    const send = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie: owner }, payload: { content: "Send only current context", providerId: "provider-a", modelId: "provider-a-model", contextHash: preview.json().contextPreview.contextHash } });
    expect(send.statusCode).toBe(409);
    expect(calls).toHaveLength(0);
  });

  it("excludes sensitive records by default and includes them only after explicit selection", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const providers = new ProviderRegistry().register(adapter("privacy-provider", "Privacy checked", calls));
    const app = await createTestServer({ store: new MemoryConversationStore(), providers, logger: false });
    servers.push(app);
    const owner = await register(app, "privacy-preview@example.com");
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "Sensitive preview" } })).json().project;
    const sensitive = (await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie: owner }, payload: { content: "Private budget limit is $8,000.", source: "Owner finance note", status: "confirmed", sensitivity: "sensitive" } })).json().memory;
    const conversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId: project.id } })).json().conversation;
    const defaultPreview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: owner }, payload: { content: "Plan the release", providerId: "privacy-provider", modelId: "privacy-provider-model" } });
    expect(defaultPreview.json().contextPreview.availableItems).toContainEqual(expect.objectContaining({ id: `memory:${sensitive.id}`, sensitivity: "sensitive" }));
    expect(defaultPreview.json().contextPreview.items.some((item: { id: string }) => item.id === `memory:${sensitive.id}`)).toBe(false);
    const authorizedPreview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: owner }, payload: { content: "Plan the release", providerId: "privacy-provider", modelId: "privacy-provider-model", includedSensitiveItemIds: [`memory:${sensitive.id}`] } });
    expect(authorizedPreview.json().contextPreview.items).toContainEqual(expect.objectContaining({ id: `memory:${sensitive.id}`, inclusionReason: "Explicitly included by the owner in this provider context preview." }));
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie: owner }, payload: { content: "Plan the release", providerId: "privacy-provider", modelId: "privacy-provider-model", contextHash: authorizedPreview.json().contextPreview.contextHash, includedSensitiveItemIds: [`memory:${sensitive.id}`] } });
    expect(response.statusCode).toBe(200);
    expect(String(calls[0]?.messages[0]?.content)).toContain("Private budget limit is $8,000.");
  });

  it("evaluates 50 human-labeled lifecycle cases without treating language similarity as approval", async () => {
    const calls: Array<{ modelId: string; messages: NormalizedMessage[] }> = [];
    const providers = new ProviderRegistry().register(adapter("eval-provider", "Evaluation response", calls));
    const store = new MemoryConversationStore();
    const app = await createTestServer({ store, providers, logger: false });
    servers.push(app);
    const owner = await register(app, "continuity-eval@example.com");
    const ownerId = (await app.inject({ url: "/api/v1/auth/me", headers: { cookie: owner } })).json().user.id as string;
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: owner }, payload: { name: "Continuity evaluation" } })).json().project;
    const memoryIds = new Map<string, string>();
    for (const testCase of continuityCases) {
      const initialStatus = testCase.status === "proposed" ? "proposed" : "confirmed";
      const created = await store.createProjectMemory(project.id, ownerId, testCase.text, `Labeled case ${testCase.id}`, undefined, initialStatus);
      expect(created, `${testCase.id} creation`).toBeDefined();
      const memoryId = created!.id;
      memoryIds.set(testCase.id, memoryId);
      if (testCase.status === "deleted") await store.deleteProjectMemory(project.id, memoryId, ownerId);
      else if (testCase.status !== "confirmed" && testCase.status !== "proposed") {
        const transition = await store.setProjectMemoryStatus(project.id, memoryId, ownerId, testCase.status);
        expect(transition, `${testCase.id} transition`).toBeDefined();
      }
    }
    const conversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: owner }, payload: { projectId: project.id } })).json().conversation;
    const longHistoryIds: string[] = [];
    for (let index = 0; index < 8; index++) {
      const message = createChatMessage({ conversationId: conversation.id, role: "user", content: `Long history entry ${index} ${"x".repeat(1000)}` });
      longHistoryIds.push(message.id);
      await store.addMessage(message);
    }
    const preview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/context-preview`, headers: { cookie: owner }, payload: { content: "Continue with the approved facts.", providerId: "eval-provider", modelId: "eval-provider-model" } });
    const previewBody = preview.json().contextPreview as { items: Array<{ id: string }>; excludedCategories: string[]; approximateTokens: number };
    const retrieved = new Set<string>(previewBody.items.map((item) => item.id));
    let truePositive = 0;
    let falsePositive = 0;
    let falseNegative = 0;
    for (const testCase of continuityCases) {
      const expected = testCase.status === "confirmed";
      const actual = retrieved.has(`memory:${memoryIds.get(testCase.id)}`);
      if (expected && actual) truePositive++;
      else if (!expected && actual) falsePositive++;
      else if (expected && !actual) falseNegative++;
    }
    const relevantDenominator = continuityCases.filter((testCase) => testCase.status === "confirmed").length;
    const includedDenominator = truePositive + falsePositive;
    expect(continuityCases).toHaveLength(50);
    expect({ truePositive, falsePositive, falseNegative, relevantDenominator, includedDenominator }).toEqual({ truePositive: relevantDenominator, falsePositive: 0, falseNegative: 0, relevantDenominator, includedDenominator: relevantDenominator });
    expect(retrieved.has(`message:${longHistoryIds[0]}`)).toBe(false);
    expect(retrieved.has(`message:${longHistoryIds.at(-1)}`)).toBe(true);
    expect(previewBody.excludedCategories).toContain("Older conversation messages were omitted to keep the recent conversation context compact");
    expect(previewBody.approximateTokens).toBeLessThan(2500);
  });
});
