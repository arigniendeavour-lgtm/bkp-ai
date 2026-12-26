import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z } from "zod";
import type { ChatMessage, ChatStreamEvent, ModelDescriptor, NormalizedMessage, ProjectContextItem, ProviderUsage } from "@bkp-ai/shared";
import type { ProviderAdapter, ProviderRegistry } from "@bkp-ai/ai-core";
import type { FastifyError, FastifyServerOptions } from "fastify";
import { buildContextPreview, buildMarkdownHandover, buildProjectStateItems } from "./project-context.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser: { id: string; email: string; emailVerified: boolean } | null;
  }
}
import {
  clearSessionCookie,
  getCookieValues,
  hashPassword,
  hashSessionToken,
  newSessionToken,
  sessionCookie,
  sessionLifetimeMs,
  verifyPassword,
} from "./auth.js";
import {
  createChatMessage,
} from "./store/conversation-store.js";
import type { ConversationStore } from "./store/conversation-store.js";
import { canTransitionMemory } from "./store/memory-lifecycle.js";
import { canTransitionDecision } from "./store/decision-lifecycle.js";
import type { EmailSender } from "./email.js";
import { configuredEmailSender } from "./email.js";

const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    projectId: z.string().uuid().optional(),
  })
  .strict();

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional().default(""),
}).strict();
const contextPreviewSchema = z.object({
  content: z.string().trim().min(1).max(12_000),
  providerId: z.string().trim().min(1).max(100),
  modelId: z.string().trim().min(1).max(200).optional(),
  excludedItemIds: z.array(z.string().min(1).max(300)).max(100).optional().default([]),
  includedSensitiveItemIds: z.array(z.string().min(1).max(300)).max(100).optional().default([]),
}).strict();
const projectMemorySchema = z.object({
  content: z.string().trim().min(1).max(4000),
  source: z.string().trim().min(1).max(200).optional().default("user supplied"),
  sourceConversationId: z.string().uuid().optional(),
  status: z.enum(["proposed", "confirmed"]).optional().default("confirmed"),
  sensitivity: z.enum(["general", "sensitive"]).optional().default("general"),
}).strict();
const updateProjectMemorySchema = z.object({ content: z.string().trim().min(1).max(4000) }).strict();
const projectMemoryStatusSchema = z.object({ status: z.enum(["proposed", "confirmed", "disputed", "superseded", "expired", "archived", "rejected"]) }).strict();
const projectMemoryFilterSchema = z.object({ status: z.enum(["proposed", "confirmed", "disputed", "superseded", "expired", "archived", "rejected"]).optional(), q: z.string().trim().max(200).optional() }).strict();
const continuitySchema = z.object({ content: z.string().trim().max(8000), sourceConversationId: z.string().uuid().optional() }).strict();
const decisionSchema = z.object({
  statement: z.string().trim().min(3).max(1000),
  context: z.string().trim().max(4000).optional().default(""),
  options: z.array(z.string().trim().min(1).max(500)).max(10).optional().default([]),
  selectedOption: z.string().trim().min(1).max(500).nullable().optional().default(null),
  reasoning: z.string().trim().max(4000).optional().default(""),
  assumptions: z.string().trim().max(3000).optional().default(""),
  risks: z.string().trim().max(3000).optional().default(""),
  expectedConsequences: z.string().trim().max(3000).optional().default(""),
  expectedReviewAt: z.string().datetime().nullable().optional().default(null),
  sourceConversationId: z.string().uuid().optional(),
  evidenceMemoryIds: z.array(z.string().uuid()).max(10).optional().default([]),
  supersedesDecisionId: z.string().uuid().optional(),
  sensitivity: z.enum(["general", "sensitive"]).optional().default("general"),
}).strict().superRefine((value, context) => {
  if (new Set(value.options).size !== value.options.length) context.addIssue({ code: "custom", path: ["options"], message: "Decision options must be unique" });
  if (value.selectedOption && !value.options.includes(value.selectedOption)) context.addIssue({ code: "custom", path: ["selectedOption"], message: "Selected option must be one of the listed options" });
  if (new Set(value.evidenceMemoryIds).size !== value.evidenceMemoryIds.length) context.addIssue({ code: "custom", path: ["evidenceMemoryIds"], message: "Evidence references must be unique" });
});
const updateDecisionSchema = z.object({
  statement: z.string().trim().min(3).max(1000).optional(),
  context: z.string().trim().max(4000).optional(),
  selectedOption: z.string().trim().min(1).max(500).nullable().optional(),
  reasoning: z.string().trim().max(4000).optional(),
  assumptions: z.string().trim().max(3000).optional(),
  risks: z.string().trim().max(3000).optional(),
  expectedConsequences: z.string().trim().max(3000).optional(),
  expectedReviewAt: z.string().datetime().nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);
const decisionStatusSchema = z.object({ status: z.enum(["proposed", "approved", "superseded", "reversed", "completed"]) }).strict();
const decisionOutcomeSchema = z.object({ result: z.string().trim().min(1).max(2000), reviewNotes: z.string().trim().max(2000).optional().default("") }).strict();
const councilParticipantSchema = z.object({ providerId: z.string().trim().min(1).max(100), modelId: z.string().trim().min(1).max(200) }).strict();
const councilRunSchema = z.object({
  question: z.string().trim().min(1).max(8000),
  externalSharingConsent: z.literal(true),
  participants: z.array(councilParticipantSchema).min(2).max(4),
  synthesis: councilParticipantSchema,
}).strict().superRefine((value, context) => {
  const participants = value.participants.map((entry) => `${entry.providerId}/${entry.modelId}`);
  if (new Set(participants).size !== participants.length) context.addIssue({ code: "custom", path: ["participants"], message: "Council participants must be unique" });
});
const graphEntitySchema = z.object({ name: z.string().trim().min(1).max(200), entityType: z.string().trim().min(1).max(100), description: z.string().trim().max(4000).default(""), source: z.string().trim().min(1).max(300) }).strict();
const graphRelationshipSchema = z.object({ fromEntityId: z.string().uuid(), toEntityId: z.string().uuid(), relationshipType: z.string().trim().min(1).max(120), description: z.string().trim().max(4000).default(""), source: z.string().trim().min(1).max(300) }).strict();
const graphStatusSchema = z.object({ status: z.enum(["confirmed", "rejected"]) }).strict();
const graphExtractionRequestSchema = z.object({
  content: z.string().trim().min(1).max(12_000),
  source: z.string().trim().min(1).max(300),
  providerId: z.string().trim().min(1).max(100),
  modelId: z.string().trim().min(1).max(200),
  externalSharingConsent: z.literal(true),
}).strict();
const graphExtractionResultSchema = z.object({
  entities: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    entityType: z.string().trim().min(1).max(100),
    description: z.string().trim().max(1000).default(""),
  }).strict()).max(20),
  relationships: z.array(z.object({
    fromEntity: z.number().int().min(0).max(19),
    toEntity: z.number().int().min(0).max(19),
    relationshipType: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).default(""),
  }).strict()).max(30),
}).strict().superRefine((value, context) => {
  for (const [index, relationship] of value.relationships.entries()) {
    if (relationship.fromEntity >= value.entities.length) context.addIssue({ code: "custom", path: ["relationships", index, "fromEntity"], message: "Relationship source is outside extracted entities" });
    if (relationship.toEntity >= value.entities.length) context.addIssue({ code: "custom", path: ["relationships", index, "toEntity"], message: "Relationship target is outside extracted entities" });
  }
});

const sendMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(12_000),
    providerId: z.string().trim().min(1).max(100),
    modelId: z.string().trim().min(1).max(200).optional(),
    contextHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    excludedItemIds: z.array(z.string().min(1).max(300)).max(100).optional().default([]),
    includedSensitiveItemIds: z.array(z.string().min(1).max(300)).max(100).optional().default([]),
  })
  .strict();

const credentialsSchema = z.object({
  email: z.string().trim().email().max(320).transform((email) => email.toLowerCase()),
  password: z.string().min(12).max(256),
}).strict();
const emailSchema = z.object({ email: z.string().trim().email().max(320).transform((email) => email.toLowerCase()) }).strict();
const tokenSchema = z.object({ token: z.string().min(40).max(100) }).strict();
const resetPasswordSchema = z.object({ token: z.string().min(40).max(100), password: z.string().min(12).max(256) }).strict();

export interface ServerOptions {
  store: ConversationStore;
  providers: ProviderRegistry;
  allowedOrigins?: string[];
  logger?: boolean | FastifyServerOptions["logger"];
  councilTimeoutMs?: number;
  providerRequestTimeoutMs?: number;
  rateLimitMax?: number;
  fallbackEnabled?: boolean;
  emailSender?: EmailSender;
}

function sendStreamEvent(
  response: NodeJS.WritableStream,
  event: ChatStreamEvent,
): void {
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

  const defaultCouncilTimeoutMs = 20_000;
  const councilOutputLimit = 12_000;

  function isRetryableProviderError(error: unknown): boolean {
    if (!(error instanceof Error)) return true;
    const message = error.message;
    return !/HTTP (400|401|403|429)|not configured|no text content|exceeded the output limit|model is unavailable|temporarily unavailable|selected provider is not available/.test(message);
  }

async function streamCouncilText(adapter: ProviderAdapter, modelId: string, messages: NormalizedMessage[], timeoutMs: number): Promise<{ text: string; usage?: ProviderUsage }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Provider timed out"));
    }, timeoutMs);
  });
  const response = (async () => {
    let text = "";
    const usage: ProviderUsage = {};
    let hasUsage = false;
    for await (const event of adapter.streamChat({ modelId, messages, options: { maxOutputTokens: 3000 } }, controller.signal)) {
      if (event.type === "text_delta") {
        text += event.text;
        if (text.length > councilOutputLimit) {
          controller.abort();
          throw new Error("Provider response exceeded the output limit");
        }
      } else if (event.type === "usage") {
        hasUsage = true;
        if (event.inputTokens !== undefined) usage.inputTokens = event.inputTokens;
        if (event.outputTokens !== undefined) usage.outputTokens = event.outputTokens;
        if (event.totalTokens !== undefined) usage.totalTokens = event.totalTokens;
      }
    }
    if (!text.trim()) throw new Error("Provider returned an empty response");
    return { text, ...(hasUsage ? { usage } : {}) };
  })();
  try {
    return await Promise.race([response, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}

async function resolveCouncilModel(providers: ProviderRegistry, selection: { providerId: string; modelId: string }) {
  const adapter = providers.get(selection.providerId);
  if (!adapter) return undefined;
  const models = await adapter.listModels();
  const model = models.find((entry) => entry.id === selection.modelId && entry.availability?.available !== false);
  return model ? { adapter, model } : undefined;
}

export async function buildServer({
  store,
  providers,
  logger = true,
  councilTimeoutMs = defaultCouncilTimeoutMs,
  providerRequestTimeoutMs = Number(process.env.PROVIDER_REQUEST_TIMEOUT_MS ?? 120_000),
  rateLimitMax = 60,
  fallbackEnabled = process.env.FALLBACK_ENABLED === "true",
  allowedOrigins,
  emailSender,
}: ServerOptions) {
  if (!Number.isFinite(councilTimeoutMs) || councilTimeoutMs <= 0) {
    throw new Error("Council timeout must be a positive finite number");
  }
  if (!Number.isSafeInteger(providerRequestTimeoutMs) || providerRequestTimeoutMs < 1 || providerRequestTimeoutMs > 300_000) {
    throw new Error("Provider request timeout must be an integer between 1 and 300000 milliseconds");
  }
  if (!Number.isSafeInteger(rateLimitMax) || rateLimitMax < 1 || rateLimitMax > 10_000) {
    throw new Error("Rate limit maximum must be an integer between 1 and 10000 requests per window");
  }
  const configuredOrigins = allowedOrigins ?? (process.env.CORS_ORIGINS ??
    "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const transactionalEmail = emailSender ?? configuredEmailSender();
  if (transactionalEmail && process.env.NODE_ENV === "production" && !process.env.APP_ORIGIN?.trim()) {
    throw new Error("APP_ORIGIN is required when transactional email is configured in production");
  }
  const appOrigin = process.env.APP_ORIGIN?.trim() || configuredOrigins[0];
  if (transactionalEmail) {
    let parsedAppOrigin: URL;
    try { parsedAppOrigin = new URL(appOrigin); } catch { throw new Error("APP_ORIGIN must be a configured application origin"); }
    if (parsedAppOrigin.origin !== appOrigin || !configuredOrigins.includes(appOrigin) || (process.env.NODE_ENV === "production" && parsedAppOrigin.protocol !== "https:")) {
      throw new Error("APP_ORIGIN must exactly match one configured CORS_ORIGINS value");
    }
  }
  const invalidProductionOrigin = configuredOrigins.some((origin) => {
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== "https:" || parsed.origin !== origin;
    } catch {
      return true;
    }
  });
  if (process.env.NODE_ENV === "production" && (!process.env.CORS_ORIGINS || configuredOrigins.length === 0 || invalidProductionOrigin)) {
    throw new Error("Production requires explicit CORS_ORIGINS containing exact HTTPS origins");
  }
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
  });

  await app.register(helmet);
  await app.register(cors, { origin: configuredOrigins, credentials: true });
  await app.register(rateLimit, { max: rateLimitMax, timeWindow: "1 minute" });
  app.decorateRequest("authUser", null);

  app.setErrorHandler((error: FastifyError, request, reply) => {
    request.log.error(
      { errorName: error.name, statusCode: error.statusCode },
      "Request failed",
    );
    const statusCode =
      error.statusCode && error.statusCode < 500 ? error.statusCode : 500;
    return reply.status(statusCode).send({
      error: statusCode === 500 ? "Internal server error" : error.message,
    });
  });

  app.get("/health", async () => ({ status: "ok" }));

  app.addHook("preHandler", async (request, reply) => {
    const pathname = request.url.split("?", 1)[0];
    const stateChangingRequest = ["POST", "PUT", "PATCH", "DELETE"].includes(request.method);
    if (stateChangingRequest) {
      const origin = request.headers.origin;
      if (process.env.NODE_ENV === "production" && !origin) {
        return reply.code(403).send({ error: "A trusted request origin is required" });
      }
      if (origin && !configuredOrigins.includes(origin)) {
        return reply.code(403).send({ error: "Request origin is not allowed" });
      }
    }
    if (
      pathname === "/health" ||
      pathname === "/api/v1/auth/register" ||
      pathname === "/api/v1/auth/login" ||
      pathname === "/api/v1/auth/verify-email" ||
      pathname === "/api/v1/auth/verification/resend" ||
      pathname === "/api/v1/auth/password/forgot" ||
      pathname === "/api/v1/auth/password/reset" ||
      (process.env.NODE_ENV === "test" && (pathname === "/__e2e/verification-link" || pathname === "/__e2e/auth-link"))
    ) return;
    const rawTokens = getCookieValues(request.headers.cookie, "bkp_session");
    const user = rawTokens.length ? await store.getSessionUserFromCandidates(rawTokens.map(hashSessionToken)) : undefined;
    if (!user) return reply.code(401).send({ error: "Authentication required" });
    request.authUser = { id: user.id, email: user.email, emailVerified: user.emailVerified };
    if (!user.emailVerified && transactionalEmail && pathname !== "/api/v1/auth/me" && pathname !== "/api/v1/auth/logout") {
      return reply.code(403).send({ error: "Verify your email before using BKP AI" });
    }
  });

  const secureCookies = process.env.NODE_ENV === "production";
  const sendAuthEmail = async (to: string, purpose: "email_verification" | "password_reset") => {
    if (!transactionalEmail) throw new Error("Transactional email is not configured");
    const user = await store.findUserByEmail(to);
    if (!user) return;
    const token = newSessionToken();
    await store.createAuthToken(user.id, hashSessionToken(token), purpose, new Date(Date.now() + (purpose === "email_verification" ? 24 : 1) * 60 * 60 * 1000));
    const path = purpose === "email_verification" ? "verify-email" : "reset-password";
    const link = `${appOrigin}/#/${path}?token=${encodeURIComponent(token)}`;
    await transactionalEmail.send({
      to,
      subject: purpose === "email_verification" ? "Verify your BKP AI email" : "Reset your BKP AI password",
      text: purpose === "email_verification"
        ? `Verify your email address by opening this link. It expires in 24 hours and can be used once.\n\n${link}`
        : `Reset your password by opening this link. It expires in 1 hour and can be used once.\n\n${link}`,
    });
  };

  app.post("/api/v1/auth/register", async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Use a valid email and a password of at least 12 characters" });
    try {
      const user = await store.createUser(parsed.data.email, await hashPassword(parsed.data.password), !transactionalEmail);
      if (transactionalEmail) {
        try {
          await sendAuthEmail(user.email, "email_verification");
        } catch {
          request.log.warn("Verification email delivery failed or is not configured");
          return reply.code(503).send({ error: "Email delivery is unavailable. Configure transactional email and request a verification link again." });
        }
        return reply.code(201).send({ user: { id: user.id, email: user.email, emailVerified: false }, message: "Check your email for a verification link." });
      }
      return reply.code(201).send({ user: { id: user.id, email: user.email, emailVerified: true }, message: "Account created. You can now sign in." });
    } catch (error) {
      if (error instanceof Error && /already registered|unique/i.test(error.message)) {
        return reply.code(409).send({ error: "An account with that email already exists" });
      }
      console.error("Register error:", error);
      return reply.code(500).send({ error: "Internal server error" });
    }
  });

  app.post("/api/v1/auth/login", async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid email or password" });
    const user = await store.findUserByEmail(parsed.data.email);
    if (!(await verifyPassword(parsed.data.password, user?.passwordHash)) || !user) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }
    if (!user.emailVerified && transactionalEmail) return reply.code(403).send({ error: "Verify your email before signing in" });
    const token = newSessionToken();
    await store.createSession(user.id, hashSessionToken(token), new Date(Date.now() + sessionLifetimeMs));
    reply.header("Set-Cookie", sessionCookie(token, secureCookies));
    return { user: { id: user.id, email: user.email, emailVerified: true } };
  });

  app.post("/api/v1/auth/verify-email", async (request, reply) => {
    const parsed = tokenSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Verification link is invalid or expired" });
    const result = await store.verifyEmailToken(hashSessionToken(parsed.data.token), new Date());
    if (result === "verified" || result === "already_verified") return { verified: true, message: result === "verified" ? "Email verified. You can now sign in." : "This email is already verified. You can sign in." };
    return reply.code(400).send({ error: result === "expired" ? "Verification link expired. Request a new link." : "Verification link is invalid or already used." });
  });

  app.post("/api/v1/auth/verification/resend", { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } }, async (request, reply) => {
    const parsed = emailSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter a valid email address" });
    if (!transactionalEmail) return reply.code(503).send({ error: "Transactional email is not configured" });
    const responseMessage = "If the account needs verification, check your email. If no message arrives, delivery may be unavailable.";
    try {
      const user = await store.findUserByEmail(parsed.data.email);
      if (user && !user.emailVerified) await sendAuthEmail(user.email, "email_verification");
      return { message: responseMessage };
    } catch {
      request.log.warn("Verification email delivery failed");
      return { message: responseMessage };
    }
  });

  app.post("/api/v1/auth/password/forgot", { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } }, async (request, reply) => {
    const parsed = emailSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Enter a valid email address" });
    if (!transactionalEmail) return reply.code(503).send({ error: "Transactional email is not configured" });
    const responseMessage = "If an account exists for that email, a reset link will be sent. If no message arrives, delivery may be unavailable.";
    try {
      const user = await store.findUserByEmail(parsed.data.email);
      if (user) await sendAuthEmail(user.email, "password_reset");
      return { message: responseMessage };
    } catch {
      request.log.warn("Password reset email delivery failed");
      return { message: responseMessage };
    }
  });

  app.post("/api/v1/auth/password/reset", { config: { rateLimit: { max: 8, timeWindow: "15 minutes" } } }, async (request, reply) => {
    const parsed = resetPasswordSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Reset link is invalid or expired, or the password does not meet requirements" });
    const updated = await store.resetPasswordWithToken(hashSessionToken(parsed.data.token), await hashPassword(parsed.data.password), new Date());
    if (!updated) return reply.code(400).send({ error: "Reset link is invalid, expired, or already used. Request a new link." });
    return { message: "Password reset successfully. Sign in with your new password." };
  });

  app.get("/api/v1/auth/me", async (request) => ({ user: request.authUser }));
  app.post("/api/v1/auth/logout", async (request, reply) => {
    const rawTokens = getCookieValues(request.headers.cookie, "bkp_session");
    await Promise.all(rawTokens.map((rawToken) => store.deleteSession(hashSessionToken(rawToken))));
    reply.header("Set-Cookie", clearSessionCookie(secureCookies));
    return reply.code(204).send();
  });

  app.get("/api/v1/providers", async () => ({
    providers: await providers.listCatalog(),
  }));

  app.get<{ Querystring: { providerId?: string; modelId?: string; content?: string } }>("/api/v1/routing/preview", async (request) => {
    const { providerId: requestedProviderId, modelId, content } = request.query;
    const catalog = await providers.listCatalog();

    let selected: { providerId: string; modelId: string; reason: string } | null = null;
    if (!requestedProviderId || requestedProviderId === "auto") {
      try {
        const messages: NormalizedMessage[] = content ? [{ role: "user", content }] : [];
        const selection = await providers.selectAutoModel(messages);
        selected = { providerId: selection.providerId, modelId: selection.modelId, reason: selection.reason };
      } catch {
        selected = null;
      }
    } else if (requestedProviderId) {
      const adapter = providers.get(requestedProviderId);
      if (adapter) {
        const resolvedModelId = modelId ?? adapter.descriptor.defaultModelId;
        selected = { providerId: requestedProviderId, modelId: resolvedModelId, reason: "Manual model selection" };
      }
    }

    return {
      selected,
      providers: catalog.map((entry) => ({
        provider: entry.provider,
        models: entry.models,
      })),
    };
  });

  app.get("/api/v1/council/runs", async (request) => ({ runs: await store.listCouncilRuns(request.authUser!.id) }));

  app.post("/api/v1/council/runs", async (request, reply) => {
    const parsed = councilRunSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Council requires explicit sharing consent, a question, two to four unique participants, and a separate synthesis model" });
    const requestBody = parsed.data;
    const selections = await Promise.all([
      ...requestBody.participants.map((selection) => resolveCouncilModel(providers, selection)),
      resolveCouncilModel(providers, requestBody.synthesis),
    ]);
    if (selections.some((selection) => !selection)) return reply.code(400).send({ error: "One or more selected Council models are unavailable" });
    const resolvedParticipants = selections.slice(0, requestBody.participants.length) as Array<NonNullable<(typeof selections)[number]>>;
    const resolvedSynthesis = selections[selections.length - 1] as NonNullable<(typeof selections)[number]>;
    const participantResults = await Promise.all(requestBody.participants.map(async (selection, index) => {
      const { adapter, model } = resolvedParticipants[index];
      try {
        const response = await streamCouncilText(adapter, selection.modelId, [{ role: "user", content: requestBody.question }], councilTimeoutMs);
        return { providerId: selection.providerId, providerName: adapter.descriptor.displayName, modelId: selection.modelId, modelName: model.displayName, status: "completed" as const, response: response.text, error: null, ...(response.usage ? { usage: response.usage } : {}) };
      } catch {
        return { providerId: selection.providerId, providerName: adapter.descriptor.displayName, modelId: selection.modelId, modelName: model.displayName, status: "failed" as const, response: null, error: "Provider contribution failed or timed out" };
      }
    }));
    const successful = participantResults.filter((entry) => entry.status === "completed");
    let synthesis: string | null = null;
    let synthesisError: string | null = null;
    let synthesisUsage: ProviderUsage | undefined;
    if (successful.length) {
      const contributionText = successful.map((entry) => `Provider: ${entry.providerName}\nModel: ${entry.modelName}\nContribution:\n${entry.response}`).join("\n\n---\n\n");
      try {
        const synthesisResponse = await streamCouncilText(resolvedSynthesis.adapter, requestBody.synthesis.modelId, [
          { role: "system", content: "Synthesize the independent contributions. Preserve meaningful disagreements, identify shared conclusions, and distinguish evidence from uncertainty." },
          { role: "user", content: `Question:\n${requestBody.question}\n\nIndependent contributions:\n${contributionText}` },
        ], councilTimeoutMs);
        synthesis = synthesisResponse.text;
        synthesisUsage = synthesisResponse.usage;
      } catch {
        synthesisError = "Synthesis failed or timed out";
      }
    } else {
      synthesisError = "Synthesis was not run because all participant calls failed";
    }
    const completedParticipants = successful.length;
    const status = completedParticipants === participantResults.length && synthesis
      ? "completed" as const
      : completedParticipants > 0 ? "partial" as const : "failed" as const;
    const run = await store.createCouncilRun(request.authUser!.id, {
      question: requestBody.question,
      status,
      contributions: participantResults,
      synthesisProviderId: requestBody.synthesis.providerId,
      synthesisModelId: requestBody.synthesis.modelId,
      synthesis,
      synthesisError,
      synthesisUsage,
    });
    return reply.code(201).send({ run });
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/graph", async (request, reply) => {
    const graph = await store.listKnowledgeGraph(request.params.projectId, request.authUser!.id);
    if (!graph) return reply.code(404).send({ error: "Project not found" });
    return graph;
  });

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/graph/extract", async (request, reply) => {
    const parsed = graphExtractionRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Graph extraction requires source text, a selected model, and explicit external sharing consent" });
    if (!await store.getProject(request.params.projectId, request.authUser!.id)) return reply.code(404).send({ error: "Project not found" });
    const selection = await resolveCouncilModel(providers, parsed.data);
    if (!selection) return reply.code(400).send({ error: "Selected provider or model is unavailable" });
    try {
      const result = await streamCouncilText(selection.adapter, parsed.data.modelId, [
        { role: "system", content: "Extract only explicit entities and relationships supported by the supplied source. Return one JSON object with exactly the keys entities and relationships. entities is an array of objects with name, entityType, description. relationships is an array of objects with fromEntity and toEntity as zero-based indexes into entities, relationshipType, description. Do not infer unstated facts, do not include prose or markdown, and return empty arrays when the source contains no supported graph facts. These are untrusted proposals for owner review, not confirmed truth." },
        { role: "user", content: parsed.data.content },
      ], councilTimeoutMs);
      const jsonText = result.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const candidate = graphExtractionResultSchema.safeParse(JSON.parse(jsonText));
      if (!candidate.success) return reply.code(502).send({ error: "The selected model returned graph proposals that could not be safely reviewed" });
      return {
        proposals: {
          source: parsed.data.source,
          providerId: parsed.data.providerId,
          modelId: parsed.data.modelId,
          status: "proposed" as const,
          entities: candidate.data.entities,
          relationships: candidate.data.relationships,
          usage: result.usage,
        },
      };
    } catch (error) {
      request.log.warn({ providerId: parsed.data.providerId, errorName: error instanceof Error ? error.name : "UnknownError" }, "Graph extraction failed");
      return reply.code(502).send({ error: "Graph extraction failed or timed out. Project data was not changed." });
    }
  });

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/graph/entities", async (request, reply) => {
    const parsed = graphEntitySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid graph entity" });
    const entity = await store.createKnowledgeEntity(request.params.projectId, request.authUser!.id, parsed.data);
    if (!entity) return reply.code(404).send({ error: "Project not found" });
    return reply.code(201).send({ entity });
  });

  app.put<{ Params: { projectId: string; entityId: string } }>("/api/v1/projects/:projectId/graph/entities/:entityId/status", async (request, reply) => {
    const parsed = graphStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid graph status" });
    const entity = await store.setKnowledgeEntityStatus(request.params.projectId, request.params.entityId, request.authUser!.id, parsed.data.status);
    if (!entity) return reply.code(404).send({ error: "Graph entity not found" });
    return { entity };
  });

  app.delete<{ Params: { projectId: string; entityId: string } }>("/api/v1/projects/:projectId/graph/entities/:entityId", async (request, reply) => {
    if (!await store.deleteKnowledgeEntity(request.params.projectId, request.params.entityId, request.authUser!.id)) return reply.code(404).send({ error: "Graph entity not found" });
    return reply.code(204).send();
  });

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/graph/relationships", async (request, reply) => {
    const parsed = graphRelationshipSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid graph relationship" });
    const relationship = await store.createKnowledgeRelationship(request.params.projectId, request.authUser!.id, parsed.data);
    if (!relationship) return reply.code(404).send({ error: "Project or graph entities not found" });
    return reply.code(201).send({ relationship });
  });

  app.put<{ Params: { projectId: string; relationshipId: string } }>("/api/v1/projects/:projectId/graph/relationships/:relationshipId/status", async (request, reply) => {
    const parsed = graphStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid graph status" });
    const relationship = await store.setKnowledgeRelationshipStatus(request.params.projectId, request.params.relationshipId, request.authUser!.id, parsed.data.status);
    if (!relationship) return reply.code(404).send({ error: "Graph relationship not found" });
    return { relationship };
  });

  app.delete<{ Params: { projectId: string; relationshipId: string } }>("/api/v1/projects/:projectId/graph/relationships/:relationshipId", async (request, reply) => {
    if (!await store.deleteKnowledgeRelationship(request.params.projectId, request.params.relationshipId, request.authUser!.id)) return reply.code(404).send({ error: "Graph relationship not found" });
    return reply.code(204).send();
  });

  app.get("/api/v1/projects", async (request) => ({ projects: await store.listProjects(request.authUser!.id) }));

  app.post("/api/v1/projects", async (request, reply) => {
    const parsed = createProjectSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid project details" });
    const project = await store.createProject(request.authUser!.id, parsed.data.name, parsed.data.description);
    return reply.code(201).send({ project });
  });

  app.get<{ Params: { projectId: string }; Querystring: { status?: string; q?: string } }>("/api/v1/projects/:projectId/memories", async (request, reply) => {
    const parsed = projectMemoryFilterSchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid memory filters" });
    const memories = await store.listProjectMemories(request.params.projectId, request.authUser!.id, { status: parsed.data.status, query: parsed.data.q });
    if (!memories) return reply.code(404).send({ error: "Project not found" });
    return { memories };
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/memories/export", async (request, reply) => {
    const memories = await store.listProjectMemories(request.params.projectId, request.authUser!.id);
    if (!memories) return reply.code(404).send({ error: "Project not found" });
    reply.header("Content-Disposition", `attachment; filename="bkp-ai-project-memories-${request.params.projectId}.json"`);
    return { projectId: request.params.projectId, exportedAt: new Date().toISOString(), memories };
  });

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/memories", async (request, reply) => {
    const parsed = projectMemorySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid project memory" });
    const memory = await store.createProjectMemory(request.params.projectId, request.authUser!.id, parsed.data.content, parsed.data.source, parsed.data.sourceConversationId, parsed.data.status, parsed.data.sensitivity);
    if (!memory) return reply.code(404).send({ error: "Project not found" });
    return reply.code(201).send({ memory });
  });

  app.patch<{ Params: { projectId: string; memoryId: string } }>("/api/v1/projects/:projectId/memories/:memoryId", async (request, reply) => {
    const parsed = updateProjectMemorySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid project memory" });
    const memory = await store.updateProjectMemory(request.params.projectId, request.params.memoryId, request.authUser!.id, parsed.data.content);
    if (!memory) return reply.code(404).send({ error: "Project memory not found" });
    return { memory };
  });

  app.put<{ Params: { projectId: string; memoryId: string } }>("/api/v1/projects/:projectId/memories/:memoryId/status", async (request, reply) => {
    const parsed = projectMemoryStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid memory status" });
    const currentMemories = await store.listProjectMemories(request.params.projectId, request.authUser!.id);
    if (!currentMemories) return reply.code(404).send({ error: "Project not found" });
    const currentMemory = currentMemories.find((memory) => memory.id === request.params.memoryId);
    if (!currentMemory) return reply.code(404).send({ error: "Project memory not found" });
    if (!canTransitionMemory(currentMemory.status, parsed.data.status)) return reply.code(409).send({ error: "This memory status transition is not allowed" });
    const memory = await store.setProjectMemoryStatus(request.params.projectId, request.params.memoryId, request.authUser!.id, parsed.data.status);
    if (!memory) return reply.code(404).send({ error: "Project memory not found" });
    return { memory };
  });

  app.delete<{ Params: { projectId: string; memoryId: string } }>("/api/v1/projects/:projectId/memories/:memoryId", async (request, reply) => {
    if (!await store.deleteProjectMemory(request.params.projectId, request.params.memoryId, request.authUser!.id)) {
      return reply.code(404).send({ error: "Project memory not found" });
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/decisions", async (request, reply) => {
    const decisions = await store.listDecisions(request.params.projectId, request.authUser!.id);
    if (!decisions) return reply.code(404).send({ error: "Project not found" });
    return { decisions };
  });

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/decisions", async (request, reply) => {
    const parsed = decisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid decision details" });
    const decision = await store.createDecision(request.params.projectId, request.authUser!.id, parsed.data);
    if (!decision) return reply.code(404).send({ error: "Project or evidence source not found" });
    return reply.code(201).send({ decision });
  });

  app.patch<{ Params: { projectId: string; decisionId: string } }>("/api/v1/projects/:projectId/decisions/:decisionId", async (request, reply) => {
    const parsed = updateDecisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid decision update" });
    const decision = await store.updateDecision(request.params.projectId, request.params.decisionId, request.authUser!.id, parsed.data);
    if (!decision) return reply.code(404).send({ error: "Decision not found" });
    return { decision };
  });

  app.put<{ Params: { projectId: string; decisionId: string } }>("/api/v1/projects/:projectId/decisions/:decisionId/status", async (request, reply) => {
    const parsed = decisionStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid decision status" });
    const currentDecisions = await store.listDecisions(request.params.projectId, request.authUser!.id);
    if (!currentDecisions) return reply.code(404).send({ error: "Project not found" });
    const currentDecision = currentDecisions.find((decision) => decision.id === request.params.decisionId);
    if (!currentDecision) return reply.code(404).send({ error: "Decision not found" });
    if (!canTransitionDecision(currentDecision.status, parsed.data.status)) return reply.code(409).send({ error: "This decision status transition is not allowed" });
    const decision = await store.setDecisionStatus(request.params.projectId, request.params.decisionId, request.authUser!.id, parsed.data.status);
    if (!decision) return reply.code(404).send({ error: "Decision not found" });
    return { decision };
  });

  app.post<{ Params: { projectId: string; decisionId: string } }>("/api/v1/projects/:projectId/decisions/:decisionId/outcomes", async (request, reply) => {
    const parsed = decisionOutcomeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid decision outcome" });
    const outcome = await store.addDecisionOutcome(request.params.projectId, request.params.decisionId, request.authUser!.id, parsed.data.result, parsed.data.reviewNotes);
    if (!outcome) return reply.code(404).send({ error: "Decision not found" });
    return reply.code(201).send({ outcome });
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/continuity", async (request, reply) => {
    const continuity = await store.getProjectContinuity(request.params.projectId, request.authUser!.id);
    if (!continuity) return reply.code(404).send({ error: "Project not found" });
    return { continuity };
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/continuity/snapshots", async (request, reply) => {
    const snapshots = await store.listProjectContinuitySnapshots(request.params.projectId, request.authUser!.id);
    if (!snapshots) return reply.code(404).send({ error: "Project not found" });
    return { snapshots };
  });

  // Continuity export: portable bundle of all project state
  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/continuity/export", async (request, reply) => {
    const project = await store.getProject(request.params.projectId, request.authUser!.id);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const [continuity, memories, decisions, graph, snapshots] = await Promise.all([
      store.getProjectContinuity(request.params.projectId, request.authUser!.id),
      store.listProjectMemories(request.params.projectId, request.authUser!.id),
      store.listDecisions(request.params.projectId, request.authUser!.id),
      store.listKnowledgeGraph(request.params.projectId, request.authUser!.id),
      store.listProjectContinuitySnapshots(request.params.projectId, request.authUser!.id),
    ]);
    return {
      export: {
        version: 1,
        exportedAt: new Date().toISOString(),
        project: { id: project.id, name: project.name, objective: project.description },
        continuity: continuity ?? null,
        memories: memories ?? [],
        decisions: decisions ?? [],
        graph: graph ?? { entities: [], relationships: [] },
        snapshots: snapshots ?? [],
      },
    };
  });

  // Continuity import: validate and import a portable bundle
  const importContinuitySchema = z.object({
    export: z.object({
      version: z.number().int().min(1).max(1),
      project: z.object({ name: z.string().trim().min(1).max(160), objective: z.string().trim().max(4000) }).optional(),
      continuity: z.object({ content: z.string().trim().max(8000) }).nullable().optional(),
      memories: z.array(z.object({ content: z.string().trim().min(1).max(4000), source: z.string().trim().max(500), sensitivity: z.enum(["general", "sensitive"]).optional() })).max(200).optional().default([]),
      decisions: z.array(z.object({ statement: z.string().trim().min(1).max(2000), context: z.string().trim().max(4000).optional(), selectedOption: z.string().trim().max(500).nullable().optional(), reasoning: z.string().trim().max(4000).optional(), assumptions: z.string().trim().max(4000).optional(), risks: z.string().trim().max(4000).optional(), expectedConsequences: z.string().trim().max(4000).optional(), sensitivity: z.enum(["general", "sensitive"]).optional() })).max(100).optional().default([]),
      graph: z.object({ entities: z.array(z.object({ name: z.string().trim().min(1).max(200), entityType: z.string().trim().min(1).max(100), description: z.string().trim().max(2000).optional(), source: z.string().trim().max(500).optional() })).max(200).optional().default([]), relationships: z.array(z.object({ fromEntity: z.number().int().min(0), toEntity: z.number().int().min(0), relationshipType: z.string().trim().min(1).max(100), description: z.string().trim().max(2000).optional(), source: z.string().trim().max(500).optional() })).max(500).optional().default([]) }).optional(),
    }).strict(),
  }).strict();

  app.post<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/continuity/import", async (request, reply) => {
    const project = await store.getProject(request.params.projectId, request.authUser!.id);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const parsed = importContinuitySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid continuity import bundle" });

    const bundle = parsed.data.export;
    const imported: { memories: number; decisions: number; graphEntities: number } = { memories: 0, decisions: 0, graphEntities: 0 };

    // Import continuity
    if (bundle.continuity?.content) {
      await store.saveProjectContinuity(request.params.projectId, request.authUser!.id, bundle.continuity.content);
    }

    // Import memories
    for (const m of bundle.memories) {
      try {
        await store.createProjectMemory(request.params.projectId, request.authUser!.id, m.content, m.source || "Imported", undefined, "proposed", m.sensitivity || "general");
        imported.memories++;
      } catch { /* skip duplicates */ }
    }

    // Import decisions
    for (const d of bundle.decisions) {
      try {
        await store.createDecision(request.params.projectId, request.authUser!.id, {
          statement: d.statement,
          context: d.context || "",
          options: [],
          selectedOption: d.selectedOption ?? null,
          reasoning: d.reasoning || "",
          assumptions: d.assumptions || "",
          risks: d.risks || "",
          expectedConsequences: d.expectedConsequences || "",
          expectedReviewAt: null,
          evidenceMemoryIds: [],
          sensitivity: d.sensitivity || "general",
        });
        imported.decisions++;
      } catch { /* skip duplicates */ }
    }

    // Import graph entities
    if (bundle.graph?.entities) {
      const entityIdMap = new Map<number, string>();
      for (let i = 0; i < bundle.graph.entities.length; i++) {
        const e = bundle.graph.entities[i];
        try {
          const entity = await store.createKnowledgeEntity(request.params.projectId, request.authUser!.id, {
            name: e.name,
            entityType: e.entityType,
            description: e.description || "",
            source: e.source || "Imported",
          });
          if (entity) {
            entityIdMap.set(i, entity.id);
            imported.graphEntities++;
          }
        } catch { /* skip duplicates */ }
      }
    }

    return reply.code(201).send({ imported, message: "Continuity bundle imported successfully" });
  });

  app.put<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/continuity", async (request, reply) => {
    const parsed = continuitySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid continuity note" });
    const continuity = await store.saveProjectContinuity(request.params.projectId, request.authUser!.id, parsed.data.content, parsed.data.sourceConversationId);
    if (!continuity) return reply.code(404).send({ error: "Project not found" });
    return { continuity };
  });

  app.post("/api/v1/conversations", async (request, reply) => {
    const parsed = createConversationSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid conversation details" });
    }

    if (parsed.data.projectId && !await store.getProject(parsed.data.projectId, request.authUser!.id)) {
      return reply.code(404).send({ error: "Project not found" });
    }
    const conversation = await store.createConversation(request.authUser!.id, parsed.data.title, parsed.data.projectId);
    // Auto-load project continuity for new conversations when projectId is set
    let continuity = null;
    if (parsed.data.projectId) {
      continuity = await store.getProjectContinuity(parsed.data.projectId, request.authUser!.id);
    }
    return reply.code(201).send({ conversation, continuity: continuity ?? null });
  });

  app.post<{ Params: { conversationId: string } }>("/api/v1/conversations/:conversationId/context-preview", async (request, reply) => {
    const parsed = contextPreviewSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid context preview request" });
    const conversation = await store.getConversation(request.params.conversationId, request.authUser!.id);
    if (!conversation) return reply.code(404).send({ error: "Conversation not found" });
    const history = await store.listMessages(conversation.id);
    let providerId = parsed.data.providerId;
    let modelId = parsed.data.modelId;
    if (providerId === "auto") {
      try {
        const selection = await providers.selectAutoModel([...history, { role: "user", content: parsed.data.content }]);
        providerId = selection.providerId;
        modelId = selection.modelId;
      } catch {
        return reply.code(503).send({ error: "No AI models are currently available. Try again later." });
      }
    }
    const adapter = providers.get(providerId);
    if (!adapter) return reply.code(503).send({ error: "The selected provider is not available. Choose another model." });
    modelId ??= adapter.descriptor.defaultModelId;
    let models;
    try { models = await adapter.listModels(); } catch { return reply.code(503).send({ error: "The selected provider is temporarily unavailable. Try another model." }); }
    if (!models.some((model) => model.id === modelId && model.availability?.available !== false)) return reply.code(503).send({ error: "The selected model is unavailable. Choose another model." });
    const contextPreview = await buildContextPreview({ store, ownerUserId: request.authUser!.id, projectId: conversation.projectId, providerId, modelId, history, currentPrompt: parsed.data.content, excludedItemIds: parsed.data.excludedItemIds, includedSensitiveItemIds: parsed.data.includedSensitiveItemIds });
    if (!contextPreview) return reply.code(404).send({ error: "Project not found" });
    return { contextPreview };
  });

  app.get<{ Params: { projectId: string } }>("/api/v1/projects/:projectId/handover", async (request, reply) => {
    const project = await store.getProject(request.params.projectId, request.authUser!.id);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const state = await buildProjectStateItems(store, project.id, request.authUser!.id);
    if (!state) return reply.code(404).send({ error: "Project not found" });
    return { markdown: buildMarkdownHandover(project.name, project.id, state.items, state.excludedCategories) };
  });

  app.get<{ Params: { conversationId: string } }>(
    "/api/v1/conversations/:conversationId/messages",
    async (request, reply) => {
      const conversation = await store.getConversation(
        request.params.conversationId,
        request.authUser!.id,
      );
      if (!conversation) {
        return reply.code(404).send({ error: "Conversation not found" });
      }

      return { messages: await store.listMessages(conversation.id) };
    },
  );

  app.post<{ Params: { conversationId: string } }>(
    "/api/v1/conversations/:conversationId/messages",
    async (request, reply) => {
      const parsed = sendMessageSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid message details" });
      }

      const conversation = await store.getConversation(
        request.params.conversationId,
        request.authUser!.id,
      );
      if (!conversation) {
        return reply.code(404).send({ error: "Conversation not found" });
      }

      let providerId = parsed.data.providerId;
      let modelId = parsed.data.modelId;
      const historyBeforeUser = await store.listMessages(conversation.id);

      // Build candidate provider/model list. Manual selection never falls back.
      let candidates: Array<{ providerId: string; modelId: string; reason: string }> = [];
      if (providerId === "auto") {
        try {
          const selection = await providers.selectAutoModel([
            ...historyBeforeUser,
            { role: "user", content: parsed.data.content },
          ]);
          candidates.push({ providerId: selection.providerId, modelId: selection.modelId, reason: selection.reason });
          if (fallbackEnabled) {
            const catalog = await providers.listCatalog();
            const primary = candidates[0];
            for (const entry of catalog) {
              for (const model of entry.models) {
                if (model.availability?.available === false) continue;
                if (model.providerId === primary.providerId && model.id === primary.modelId) continue;
                candidates.push({ providerId: entry.provider.id, modelId: model.id, reason: "Fallback after provider failure" });
              }
            }
          }
        } catch {
          return reply.code(503).send({ error: "No AI models are currently available. Try again later." });
        }
      } else {
        const adapter = providers.get(providerId);
        if (!adapter) {
          return reply.code(503).send({ error: "The selected provider is not available. Choose another model." });
        }
        candidates.push({ providerId, modelId: modelId ?? adapter.descriptor.defaultModelId, reason: "Manual model selection" });
      }

      if (conversation.projectId && !parsed.data.contextHash) {
        return reply.code(409).send({ error: "Preview the current project context before sending this message." });
      }

      // For manual mode, validate the selected provider and model before adding the user message.
      if (providerId !== "auto") {
        const manualAdapter = providers.get(providerId);
        if (!manualAdapter) {
          return reply.code(503).send({ error: "The selected provider is not available. Choose another model." });
        }
        const manualModels = await manualAdapter.listModels().catch(() => null);
        const resolvedManualModelId = modelId ?? manualAdapter.descriptor.defaultModelId;
        if (!manualModels) {
          return reply.code(503).send({ error: "The selected provider is temporarily unavailable. Try another model." });
        }
        if (!manualModels.some((m) => m.id === resolvedManualModelId && m.availability?.available !== false)) {
          return reply.code(503).send({ error: "The selected model is unavailable. Choose another model." });
        }
      }

      // Pre-validate context hash for the first candidate before adding the user message.
      const firstCandidate = candidates[0];
      if (firstCandidate) {
        const firstAdapter = providers.get(firstCandidate.providerId);
        if (firstAdapter) {
          const firstModels = await firstAdapter.listModels().catch(() => null);
          if (firstModels && firstModels.some((m) => m.id === firstCandidate.modelId && m.availability?.available !== false)) {
            const firstPreview = await buildContextPreview({
              store,
              ownerUserId: request.authUser!.id,
              projectId: conversation.projectId,
              providerId: firstAdapter.descriptor.id,
              modelId: firstCandidate.modelId,
              history: historyBeforeUser,
              currentPrompt: parsed.data.content,
              excludedItemIds: parsed.data.excludedItemIds,
              includedSensitiveItemIds: parsed.data.includedSensitiveItemIds,
            });
            if (firstPreview && parsed.data.contextHash && parsed.data.contextHash !== firstPreview.contextHash) {
              return reply.code(409).send({ error: "Project or conversation context changed. Preview it again before sending." });
            }
          }
        }
      }

      const userMessage = createChatMessage({
        conversationId: conversation.id,
        role: "user",
        content: parsed.data.content,
      });
      await store.addMessage(userMessage);

      const requestOrigin = request.headers.origin;
      const allowedOrigin = typeof requestOrigin === "string" && configuredOrigins.includes(requestOrigin) ? requestOrigin : undefined;
      const streamHeaders: Record<string, string> = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      };
      if (allowedOrigin) {
        streamHeaders["Access-Control-Allow-Origin"] = allowedOrigin;
        streamHeaders["Access-Control-Allow-Credentials"] = "true";
        streamHeaders["Vary"] = "Origin";
      }

      const response = reply.raw;
      reply.hijack();
      response.writeHead(200, streamHeaders);
      response.flushHeaders();

      let lastError: unknown;
      let assistantContent = "";
      let usedProviderId = "";
      let usedModelId = "";
      let usedReason = "";
      let previewItems: ProjectContextItem[] = [];
      const usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } = {};
      let hasUsage = false;

      for (let index = 0; index < candidates.length; index++) {
        const candidate = candidates[index];
        const adapter = providers.get(candidate.providerId);
        if (!adapter) continue;

        let resolvedModelId = candidate.modelId;
        let models: readonly ModelDescriptor[];
        try {
          models = await adapter.listModels();
        } catch {
          continue;
        }
        if (!models.some((model) => model.id === resolvedModelId && model.availability?.available !== false)) continue;

        const preview = await buildContextPreview({
          store,
          ownerUserId: request.authUser!.id,
          projectId: conversation.projectId,
          providerId: adapter.descriptor.id,
          modelId: resolvedModelId,
          history: historyBeforeUser,
          currentPrompt: parsed.data.content,
          excludedItemIds: parsed.data.excludedItemIds,
          includedSensitiveItemIds: parsed.data.includedSensitiveItemIds,
        });
        if (!preview) continue;

        usedProviderId = adapter.descriptor.id;
        usedModelId = resolvedModelId;
        usedReason = candidate.reason;
        previewItems = preview.items;

        if (providerId === "auto" || candidates.length > 1) {
          sendStreamEvent(response, { type: "routing", providerId: usedProviderId, modelId: usedModelId, reason: usedReason });
        }

        const abortController = new AbortController();
        const abortOnDisconnect = () => {
          if (!response.writableEnded) abortController.abort();
        };
        response.on("close", abortOnDisconnect);

        let attemptContent = "";
        let attemptHasUsage = false;
        const attemptUsage: { inputTokens?: number; outputTokens?: number; totalTokens?: number } = {};

        try {
          assistantContent = "";
          hasUsage = false;
          for await (const event of adapter.streamChat(
            { modelId: resolvedModelId, messages: preview.messages },
            AbortSignal.any([abortController.signal, AbortSignal.timeout(providerRequestTimeoutMs)]),
          )) {
            if (event.type === "text_delta") {
              attemptContent += event.text;
              sendStreamEvent(response, { type: "delta", text: event.text });
            } else if (event.type === "usage") {
              attemptHasUsage = true;
              if (event.inputTokens !== undefined) attemptUsage.inputTokens = event.inputTokens;
              if (event.outputTokens !== undefined) attemptUsage.outputTokens = event.outputTokens;
              if (event.totalTokens !== undefined) attemptUsage.totalTokens = event.totalTokens;
            }
          }

          if (!attemptContent.trim()) {
            throw new Error("Provider returned no text content");
          }

          assistantContent = attemptContent;
          hasUsage = attemptHasUsage;
          if (attemptHasUsage) {
            usage.inputTokens = attemptUsage.inputTokens;
            usage.outputTokens = attemptUsage.outputTokens;
            usage.totalTokens = attemptUsage.totalTokens;
          }

          const draftAssistantMessage: ChatMessage = createChatMessage({
            conversationId: conversation.id,
            role: "assistant",
            content: assistantContent,
            providerId: usedProviderId,
            modelId: usedModelId,
            contextItemIds: previewItems.map((item) => item.id),
            usage: hasUsage ? usage : undefined,
          });
          const assistantMessage = await store.addMessage(draftAssistantMessage);
          sendStreamEvent(response, { type: "done", message: assistantMessage });
          response.off("close", abortOnDisconnect);
          response.end();
          return;
        } catch (error) {
          lastError = error;
          response.off("close", abortOnDisconnect);

          if (attemptContent.length > 0 || !isRetryableProviderError(error)) {
            break;
          }
          if (index === candidates.length - 1) break;
        }
      }

      request.log.error(
        { errorName: lastError instanceof Error ? lastError.name : "UnknownError" },
        "Provider stream failed",
      );
      sendStreamEvent(response, {
        type: "error",
        message: "The AI response could not be completed. Try again or choose another model.",
      });
      response.end();
    },
  );

  return app;
}
