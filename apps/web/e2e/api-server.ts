import { ProviderRegistry } from "@bkp-ai/ai-core";
import type { ModelDescriptor, ProviderDescriptor } from "@bkp-ai/shared";
import type { ProviderAdapter } from "@bkp-ai/ai-core";
import { getCookie, hashSessionToken } from "../../api/src/auth.js";
import { buildServer } from "../../api/src/app.js";
import { MemoryConversationStore } from "../../api/src/store/memory-store.js";

function fixtureProvider(id: string, name: string, modelId: string): ProviderAdapter {
  const descriptor: ProviderDescriptor = {
    id,
    displayName: name,
    kind: "gateway",
    description: "Deterministic Playwright fixture; not a live provider connection.",
    defaultModelId: modelId,
    capabilities: { streaming: true },
  };
  const model: ModelDescriptor = {
    id: modelId,
    providerId: id,
    displayName: `${name} model`,
    capabilities: { streaming: true },
  };
  return {
    descriptor,
    listModels: async () => [model],
    async *streamChat(request) {
      if (id === "failure-simulator") throw new Error("synthetic secret provider failure");
      if (id === "graph-simulator") {
        yield {
          type: "text_delta",
          text: JSON.stringify({
            entities: [
              { name: "Service Apex", entityType: "service", description: "Primary application" },
              { name: "Database Zed", entityType: "database", description: "Stores project state" },
            ],
            relationships: [{ fromEntity: 0, toEntity: 1, relationshipType: "uses", description: "Persists application state" }],
          }),
        };
      } else {
        const response = id === "synthesis-simulator"
          ? "Council synthesis: shared conclusions and remaining disagreement."
          : `${name} response: project context received.`;
        yield { type: "text_delta", text: response };
      }
      if (request.modelId) yield { type: "usage", inputTokens: 17, outputTokens: 9, totalTokens: 26 };
      yield { type: "finish", reason: "stop" };
    },
  };
}

const providers = new ProviderRegistry()
  .register(fixtureProvider("openai-simulator", "OpenAI test adapter", "openai-test-model"))
  .register(fixtureProvider("anthropic-simulator", "Anthropic test adapter", "anthropic-test-model"))
  .register(fixtureProvider("synthesis-simulator", "Council synthesis test adapter", "synthesis-test-model"))
  .register(fixtureProvider("graph-simulator", "Graph extraction test adapter", "graph-test-model"))
  .register(fixtureProvider("failure-simulator", "Failure recovery test adapter", "failure-test-model"));

const authLinks = new Map<string, string>();

const store = new MemoryConversationStore();

const app = await buildServer({
  store,
  providers,
  allowedOrigins: ["http://127.0.0.1:4173"],
  logger: false,
  providerRequestTimeoutMs: 5_000,
  councilTimeoutMs: 5_000,
  rateLimitMax: 500,
  emailSender: { send: async ({ to, text }) => { if (text.includes("/#/verify-email?token=") || text.includes("/#/reset-password?token=")) authLinks.set(to, text.match(/https?:\/\/[^\s]+/)?.[0] ?? ""); } },
});

app.get("/__e2e/verification-link", async (request, reply) => {
  const email = (request.query as { email?: string }).email;
  const link = email ? authLinks.get(email) : undefined;
  if (!link) return reply.code(404).send({ error: "No test verification email" });
  authLinks.delete(email!);
  return { link };
});

app.get("/__e2e/auth-link", async (request, reply) => {
  const email = (request.query as { email?: string }).email;
  const link = email ? authLinks.get(email) : undefined;
  if (!link) return reply.code(404).send({ error: "No test auth email" });
  authLinks.delete(email!);
  return { link };
});

app.post("/__e2e/expire-session", async (request, reply) => {
  const { email } = request.body as { email?: string };
  const rawToken = getCookie(request.headers.cookie, "bkp_session");
  const user = email ? await store.findUserByEmail(email) : undefined;
  if (!user || !rawToken) return reply.code(400).send({ error: "Test session not found" });
  await store.createSession(user.id, hashSessionToken(rawToken), new Date(Date.now() - 1));
  return reply.code(204).send();
});

await app.listen({ host: "127.0.0.1", port: 3000 });
const shutdown = () => void app.close();
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
