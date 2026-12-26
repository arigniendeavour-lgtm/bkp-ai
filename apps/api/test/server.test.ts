import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { ProviderRegistry } from "@bkp-ai/ai-core";
import type { ProviderAdapter } from "@bkp-ai/ai-core";
import type { ModelDescriptor, ProviderDescriptor } from "@bkp-ai/shared";
import { MockProvider } from "@bkp-ai/providers";
import { MemoryConversationStore } from "../src/store/memory-store.js";
import { hashSessionToken, newSessionToken, sessionCookie } from "../src/auth.js";
import type { EmailSender } from "../src/email.js";

const servers: Array<Awaited<ReturnType<typeof buildServer>>> = [];
const deliveredEmails: Array<{ to: string; subject: string; text: string }> = [];
const testEmailSender: EmailSender = { send: async (message) => { deliveredEmails.push(message); } };

async function createConfiguredServer(options: Parameters<typeof buildServer>[0]) {
  return buildServer({ ...options, emailSender: options.emailSender ?? testEmailSender });
}

async function createTestServer() {
  const app = await createConfiguredServer({
    store: new MemoryConversationStore(),
    providers: new ProviderRegistry().register(new MockProvider(0)),
    logger: false,
  });
  servers.push(app);
  return app;
}

function councilAdapter(id: string, response: string, onCall?: (messages: unknown[]) => void): ProviderAdapter {
  const descriptor: ProviderDescriptor = { id, displayName: `Provider ${id}`, kind: "gateway", description: "Council test adapter", defaultModelId: `${id}-model`, capabilities: { streaming: true } };
  const model: ModelDescriptor = { id: `${id}-model`, providerId: id, displayName: `Model ${id}`, capabilities: { streaming: true } };
  return {
    descriptor,
    listModels: async () => [model],
    async *streamChat(request) {
      onCall?.(request.messages);
      if (response === "THROW") throw new Error("private provider response body");
      yield { type: "text_delta", text: response };
      yield { type: "finish", reason: "stop" };
    },
  };
}

async function register(app: Awaited<ReturnType<typeof buildServer>>, email: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: { email, password: "correct horse battery staple" },
  });
  const verificationEmail = [...deliveredEmails].reverse().find((message) => message.to === email && message.subject.includes("Verify"));
  if (response.statusCode === 201 && verificationEmail) {
    const rawToken = verificationEmail.text.match(/token=([^\s]+)/)?.[1];
    if (!rawToken) throw new Error("Test verification email did not contain a token");
    await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: decodeURIComponent(rawToken) } });
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } });
    const loginCookie = login.headers["set-cookie"];
    return { response, cookie: typeof loginCookie === "string" ? loginCookie.split(";")[0] : undefined };
  }
  const setCookie = response.headers["set-cookie"];
  return { response, cookie: typeof setCookie === "string" ? setCookie.split(";")[0] : undefined };
}

function deliveredToken(email: string, subject: string): string {
  const message = [...deliveredEmails].reverse().find((entry) => entry.to === email && entry.subject.includes(subject));
  const token = message?.text.match(/token=([^\s]+)/)?.[1];
  if (!token) throw new Error(`Missing mocked ${subject} message`);
  return decodeURIComponent(token);
}

async function sendProjectMessage(app: Awaited<ReturnType<typeof buildServer>>, cookie: string, conversationId: string, content: string, providerId: string, modelId?: string) {
  const preview = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/context-preview`, headers: { cookie }, payload: { content, providerId, modelId } });
  return app.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie }, payload: { content, providerId, modelId, contextHash: preview.json().contextPreview.contextHash } });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe("BKP AI API", () => {
  it("verifies email with a single-use expiring link and allows safe resend", async () => {
    deliveredEmails.length = 0;
    const store = new MemoryConversationStore();
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);
    const email = "verify-lifecycle@example.com";
    const registration = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, password: "correct horse battery staple" } });
    expect(registration.statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } })).statusCode).toBe(403);
    const firstToken = deliveredToken(email, "Verify");
    const resent = await app.inject({ method: "POST", url: "/api/v1/auth/verification/resend", payload: { email } });
    expect(resent.statusCode).toBe(200);
    expect(resent.json().message).not.toContain(email);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: firstToken } })).statusCode).toBe(400);
    const secondToken = deliveredToken(email, "Verify");
    const verified = await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: secondToken } });
    expect(verified.json()).toMatchObject({ verified: true });
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: secondToken } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } })).statusCode).toBe(200);

    const expiredUser = await store.createUser("verify-expired@example.com", "hash");
    const expiredToken = newSessionToken();
    await store.createAuthToken(expiredUser.id, hashSessionToken(expiredToken), "email_verification", new Date(Date.now() - 1000));
    const expired = await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", payload: { token: expiredToken } });
    expect(expired.statusCode).toBe(400);
    expect(expired.json().error).toContain("expired");
  });

  it("resets passwords once, invalidates every existing session, and hides account existence", async () => {
    deliveredEmails.length = 0;
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);
    const email = "reset-lifecycle@example.com";
    await register(app, email);
    const sessionA = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } });
    const sessionB = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } });
    const cookieA = (sessionA.headers["set-cookie"] as string).split(";")[0];
    const cookieB = (sessionB.headers["set-cookie"] as string).split(";")[0];
    const unknown = await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: "nobody@example.com" } });
    const known = await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email } });
    expect(known.statusCode).toBe(unknown.statusCode);
    expect(known.json()).toEqual(unknown.json());
    const token = deliveredToken(email, "Reset");
    const reset = await app.inject({ method: "POST", url: "/api/v1/auth/password/reset", payload: { token, password: "a brand new secure passphrase" } });
    expect(reset.statusCode).toBe(200);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: cookieA } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: cookieB } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/password/reset", payload: { token, password: "another secure passphrase" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "correct horse battery staple" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email, password: "a brand new secure passphrase" } })).statusCode).toBe(200);
  });

  it("authenticates using the newest valid session when stale and valid cookies are sent together", async () => {
    const store = new MemoryConversationStore();
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);
    const email = "multi-cookie@example.com";
    const { cookie: cookieA } = await register(app, email);
    const tokenA = (cookieA as string).split("=")[1] as string;
    const user = await store.findUserByEmail(email);
    if (!user) throw new Error("multi-cookie test user was not created");
    const staleToken = newSessionToken();
    await store.createSession(user.id, hashSessionToken(staleToken), new Date(Date.now() - 1000));
    const recovered = await app.inject({
      url: "/api/v1/auth/me",
      headers: { cookie: `bkp_session=${staleToken}; bkp_session=${tokenA}` },
    });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({ user: { id: user.id, email } });
    const staleOnly = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: `bkp_session=${staleToken}` } });
    expect(staleOnly.statusCode).toBe(401);
  });

  it("keeps independent device sessions valid until a password reset invalidates them", async () => {
    const store = new MemoryConversationStore();
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);
    const email = "independent-devices@example.com";
    const { cookie: cookieA } = await register(app, email);
    const tokenA = (cookieA as string).split("=")[1] as string;
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "correct horse battery staple" },
    });
    expect(second.statusCode).toBe(200);
    const setCookie = second.headers["set-cookie"];
    const cookieB = typeof setCookie === "string" ? setCookie.split(";")[0] : "";
    const tokenB = cookieB.split("=")[1] as string;
    expect(tokenB).not.toBe(tokenA);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: cookieA } })).statusCode).toBe(200);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie: cookieB } })).statusCode).toBe(200);
    expect(await store.getSessionUser(hashSessionToken(tokenA))).toMatchObject({ id: (await store.findUserByEmail(email))?.id });
    expect(await store.getSessionUser(hashSessionToken(tokenB))).toMatchObject({ id: (await store.findUserByEmail(email))?.id });
  });

  it("recovers from an expired session when a newly created valid cookie is also sent", async () => {
    const store = new MemoryConversationStore();
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);
    const email = "expired-recovery@example.com";
    const { cookie: cookieA } = await register(app, email);
    const tokenA = (cookieA as string).split("=")[1] as string;
    const user = await store.findUserByEmail(email);
    if (!user) throw new Error("expired recovery test user was not created");
    await store.createSession(user.id, hashSessionToken(tokenA), new Date(Date.now() - 1000));
    const expiredOnly = await app.inject({ url: "/api/v1/auth/me", headers: { cookie: `bkp_session=${tokenA}` } });
    expect(expiredOnly.statusCode).toBe(401);
    const relogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "correct horse battery staple" },
    });
    expect(relogin.statusCode).toBe(200);
    const tokenB = (relogin.headers["set-cookie"] as string).split(";")[0].split("=")[1] as string;
    const recovered = await app.inject({
      url: "/api/v1/auth/me",
      headers: { cookie: `bkp_session=${tokenA}; bkp_session=${tokenB}` },
    });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({ user: { id: user.id, email } });
  });

  it("rejects expired reset tokens and reports missing or failed email delivery clearly", async () => {
    const store = new MemoryConversationStore();
    const failingSender: EmailSender = { send: async () => { throw new Error("private SMTP response with secret"); } };
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), emailSender: failingSender, logger: false });
    servers.push(app);
    const user = await store.createUser("reset-expired@example.com", "hash");
    const expiredToken = newSessionToken();
    await store.createAuthToken(user.id, hashSessionToken(expiredToken), "password_reset", new Date(Date.now() - 1000));
    const expired = await app.inject({ method: "POST", url: "/api/v1/auth/password/reset", payload: { token: expiredToken, password: "another secure passphrase" } });
    expect(expired.statusCode).toBe(400);
    const deliveryFailure = await app.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: user.email } });
    expect(deliveryFailure.statusCode).toBe(200);
    expect(deliveryFailure.json().message).toContain("delivery may be unavailable");
    expect(JSON.stringify(deliveryFailure.json())).not.toContain("private SMTP response");

    const noEmail = await buildServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(noEmail);
    const unavailable = await noEmail.inject({ method: "POST", url: "/api/v1/auth/password/forgot", payload: { email: "nobody@example.com" } });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().error).toContain("not configured");
  });
  it("enforces a validated per-process request threshold", async () => {
    const providers = new ProviderRegistry().register(new MockProvider(0));
    await expect(buildServer({ store: new MemoryConversationStore(), providers, logger: false, rateLimitMax: 0 })).rejects.toThrow("Rate limit maximum must be an integer");
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers, logger: false, rateLimitMax: 2 });
    servers.push(app);
    expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    expect((await app.inject({ url: "/health" })).statusCode).toBe(429);
  });

  it("requires authentication and explicit consent before running Council adapters", async () => {
    let calls = 0;
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(councilAdapter("c1", "one", () => { calls++; })).register(councilAdapter("c2", "two", () => { calls++; })).register(councilAdapter("synth", "combined", () => { calls++; })), logger: false });
    servers.push(app);
    const payload = { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "c1", modelId: "c1-model" }, { providerId: "c2", modelId: "c2-model" }], synthesis: { providerId: "synth", modelId: "synth-model" } };
    const unauthenticated = await app.inject({ method: "POST", url: "/api/v1/council/runs", payload });
    const { cookie } = await register(app, "council-consent@example.com");
    const noConsent = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { ...payload, externalSharingConsent: false } });
    expect(unauthenticated.statusCode).toBe(401);
    expect(noConsent.statusCode).toBe(400);
    expect(calls).toBe(0);
  });

  it("runs Council participants concurrently and stores inspectable contributions and separate synthesis", async () => {
    let active = 0;
    let maximumActive = 0;
    const participant = (id: string, response: string): ProviderAdapter => {
      const base = councilAdapter(id, response);
      return { ...base, async *streamChat() { active++; maximumActive = Math.max(maximumActive, active); await new Promise((resolve) => setTimeout(resolve, 15)); active--; yield { type: "text_delta", text: response }; } };
    };
    const synth = councilAdapter("synth", "Combined: common point and disagreement");
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(participant("c1", "Contribution one")).register(participant("c2", "Contribution two")).register(synth), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-success@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "c1", modelId: "c1-model" }, { providerId: "c2", modelId: "c2-model" }], synthesis: { providerId: "synth", modelId: "synth-model" } } });
    const { run } = response.json();
    const listed = await app.inject({ url: "/api/v1/council/runs", headers: { cookie } });
    expect(response.statusCode).toBe(201);
    expect(maximumActive).toBe(2);
    expect(run.status).toBe("completed");
    expect(run.contributions).toMatchObject([{ status: "completed", response: "Contribution one" }, { status: "completed", response: "Contribution two" }]);
    expect(run.synthesis).toBe("Combined: common point and disagreement");
    expect(listed.json().runs).toHaveLength(1);
  });

  it("attributes provider-reported Council usage to each participant and synthesis model", async () => {
    const metered = (id: string, response: string, inputTokens: number, outputTokens: number): ProviderAdapter => ({
      ...councilAdapter(id, response),
      async *streamChat() {
        yield { type: "text_delta", text: response };
        yield { type: "usage", inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
      },
    });
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(metered("meter-a", "A", 10, 3)).register(metered("meter-b", "B", 20, 4)).register(metered("meter-synth", "Combined", 31, 6)), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-usage@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare", externalSharingConsent: true, participants: [{ providerId: "meter-a", modelId: "meter-a-model" }, { providerId: "meter-b", modelId: "meter-b-model" }], synthesis: { providerId: "meter-synth", modelId: "meter-synth-model" } } });
    expect(response.json().run).toMatchObject({ contributions: [{ usage: { inputTokens: 10, outputTokens: 3, totalTokens: 13 } }, { usage: { inputTokens: 20, outputTokens: 4, totalTokens: 24 } }], synthesisUsage: { inputTokens: 31, outputTokens: 6, totalTokens: 37 } });
    expect(JSON.stringify(response.json().run)).not.toContain("cost");
  });

  it("retains successful Council contributions and scrubs participant failures", async () => {
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(councilAdapter("c1", "Contribution one")).register(councilAdapter("c2", "THROW")).register(councilAdapter("synth", "Combined from one")), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-partial@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "c1", modelId: "c1-model" }, { providerId: "c2", modelId: "c2-model" }], synthesis: { providerId: "synth", modelId: "synth-model" } } });
    const { run } = response.json();
    expect(run.status).toBe("partial");
    expect(run.contributions[1]).toMatchObject({ status: "failed", response: null, error: "Provider contribution failed or timed out" });
    expect(JSON.stringify(run)).not.toContain("private provider response body");
    expect(run.synthesis).toBe("Combined from one");
  });

  it("aborts timed out Council calls and records a safe partial result", async () => {
    let timedOutSignal: AbortSignal | undefined;
    let participantCalls = 0;
    const slow: ProviderAdapter = {
      ...councilAdapter("slow", "unused"),
      async *streamChat(_request, signal) {
        participantCalls++;
        timedOutSignal = signal;
        await new Promise<void>(() => undefined);
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(slow).register(councilAdapter("fast", "Contribution")).register(councilAdapter("synth", "Synthesis")), councilTimeoutMs: 5, logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-timeout@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "slow", modelId: "slow-model" }, { providerId: "fast", modelId: "fast-model" }], synthesis: { providerId: "synth", modelId: "synth-model" } } });
    expect(response.statusCode).toBe(201);
    expect(response.json().run).toMatchObject({ status: "partial", contributions: [{ status: "failed", error: "Provider contribution failed or timed out" }, { status: "completed", response: "Contribution" }], synthesis: "Synthesis" });
    expect(participantCalls).toBe(1);
    expect(timedOutSignal?.aborted).toBe(true);
  });

  it("skips Council synthesis when every participant fails", async () => {
    let synthesisCalls = 0;
    const synthesis: ProviderAdapter = {
      ...councilAdapter("synth", "unused"),
      async *streamChat() {
        synthesisCalls++;
        yield { type: "text_delta", text: "must not run" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(councilAdapter("c1", "THROW")).register(councilAdapter("c2", "THROW")).register(synthesis), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-all-failed@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "c1", modelId: "c1-model" }, { providerId: "c2", modelId: "c2-model" }], synthesis: { providerId: "synth", modelId: "synth-model" } } });
    expect(response.statusCode).toBe(201);
    expect(response.json().run).toMatchObject({ status: "failed", synthesis: null, synthesisError: "Synthesis was not run because all participant calls failed", contributions: [{ status: "failed" }, { status: "failed" }] });
    expect(synthesisCalls).toBe(0);
  });

  it("retains completed Council contributions when synthesis fails and scrubs its error", async () => {
    const syntheticKey = "synthetic-council-secret";
    const synthesis: ProviderAdapter = {
      ...councilAdapter("synth-fails", "unused"),
      async *streamChat() { throw new Error(`upstream rejected ${syntheticKey}`); },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(councilAdapter("council-a", "Contribution A")).register(councilAdapter("council-b", "Contribution B")).register(synthesis), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "council-synthesis-failure@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/council/runs", headers: { cookie }, payload: { question: "Compare these options", externalSharingConsent: true, participants: [{ providerId: "council-a", modelId: "council-a-model" }, { providerId: "council-b", modelId: "council-b-model" }], synthesis: { providerId: "synth-fails", modelId: "synth-fails-model" } } });
    expect(response.statusCode).toBe(201);
    expect(response.body).not.toContain(syntheticKey);
    expect(response.json().run).toMatchObject({ status: "partial", contributions: [{ status: "completed", response: "Contribution A" }, { status: "completed", response: "Contribution B" }], synthesis: null, synthesisError: "Synthesis failed or timed out" });
  });

  it("does not retry or silently switch providers after a chat stream failure", async () => {
    let failedProviderCalls = 0;
    let fallbackProviderCalls = 0;
    const failedProvider: ProviderAdapter = {
      ...councilAdapter("selected", "unused"),
      async *streamChat() {
        failedProviderCalls++;
        yield { type: "text_delta", text: "partial output" };
        throw new Error("private upstream response");
      },
    };
    const fallbackProvider: ProviderAdapter = {
      ...councilAdapter("fallback", "should not run"),
      async *streamChat() {
        fallbackProviderCalls++;
        yield { type: "text_delta", text: "should not run" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(failedProvider).register(fallbackProvider), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "provider-failure@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Try the selected provider", providerId: "selected", modelId: "selected-model" } });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("The AI response could not be completed. Try again or choose another model.");
    expect(response.body).not.toContain("private upstream response");
    expect(failedProviderCalls).toBe(1);
    expect(fallbackProviderCalls).toBe(0);
    expect((await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages.map((message: { role: string }) => message.role)).toEqual(["user"]);
  });

  it("persists only token usage reported by the selected provider", async () => {
    const metered: ProviderAdapter = {
      ...councilAdapter("metered", "unused"),
      async *streamChat() {
        yield { type: "text_delta", text: "Metered response" };
        yield { type: "usage", inputTokens: 23, outputTokens: 7, totalTokens: 30 };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(metered), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "usage@example.com");
    const conversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json().conversation;
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Count actual provider usage", providerId: "metered", modelId: "metered-model" } });
    expect(response.body).toContain('"usage":{"inputTokens":23,"outputTokens":7,"totalTokens":30}');
    const history = (await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages;
    expect(history.at(-1).usage).toEqual({ inputTokens: 23, outputTokens: 7, totalTokens: 30 });
  });

  it("keeps graph records sourced, project-scoped, reviewable and owner-isolated", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "graph-owner@example.com");
    const { cookie: otherCookie } = await register(app, "graph-other@example.com");
    const project = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Graph project" } });
    const projectId = project.json().project.id as string;
    const first = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/entities`, headers: { cookie }, payload: { name: "BKP", entityType: "system", description: "Knowledge platform", source: "User notes" } });
    const second = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/entities`, headers: { cookie }, payload: { name: "Project memory", entityType: "concept", description: "Saved facts", source: "Architecture review" } });
    const fromEntityId = first.json().entity.id as string;
    const toEntityId = second.json().entity.id as string;
    const relationship = await app.inject({ method: "POST", url: `/api/v1/projects/${projectId}/graph/relationships`, headers: { cookie }, payload: { fromEntityId, toEntityId, relationshipType: "uses", description: "Context continuity", source: "User decision" } });
    const relationshipId = relationship.json().relationship.id as string;
    const rejected = await app.inject({ method: "PUT", url: `/api/v1/projects/${projectId}/graph/relationships/${relationshipId}/status`, headers: { cookie }, payload: { status: "rejected" } });
    const hidden = await app.inject({ url: `/api/v1/projects/${projectId}/graph`, headers: { cookie: otherCookie } });
    expect(project.statusCode).toBe(201);
    expect(first.json().entity).toMatchObject({ name: "BKP", source: "User notes", status: "confirmed" });
    expect(relationship.statusCode).toBe(201);
    expect(rejected.json().relationship.status).toBe("rejected");
    expect(hidden.statusCode).toBe(404);
    const removed = await app.inject({ method: "DELETE", url: `/api/v1/projects/${projectId}/graph/entities/${fromEntityId}`, headers: { cookie } });
    const graph = await app.inject({ url: `/api/v1/projects/${projectId}/graph`, headers: { cookie } });
    expect(removed.statusCode).toBe(204);
    expect(graph.json().entities).toHaveLength(1);
    expect(graph.json().relationships).toEqual([]);
  });

  it("returns owner-reviewed graph extraction proposals without trusting or persisting model output", async () => {
    let calls = 0;
    let sentSource = "";
    const extractor: ProviderAdapter = {
      descriptor: { id: "extractor", displayName: "Extractor", kind: "gateway", description: "Extraction fixture", defaultModelId: "extractor-model", capabilities: { streaming: true } },
      listModels: async () => [{ id: "extractor-model", providerId: "extractor", displayName: "Extractor model", capabilities: { streaming: true } }],
      async *streamChat(request) {
        calls++;
        sentSource = String(request.messages.at(-1)?.content ?? "");
        yield { type: "text_delta", text: JSON.stringify({ entities: [{ name: "BKP AI", entityType: "product", description: "Continuity platform" }, { name: "PostgreSQL", entityType: "technology", description: "Persistent store" }], relationships: [{ fromEntity: 0, toEntity: 1, relationshipType: "uses", description: "Stores project state" }] }) };
        yield { type: "usage", inputTokens: 43, outputTokens: 21, totalTokens: 64 };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(extractor), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "graph-extract-owner@example.com");
    const { cookie: otherCookie } = await register(app, "graph-extract-other@example.com");
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Extraction project" } })).json().project;
    const url = `/api/v1/projects/${project.id}/graph/extract`;
    const payload = { content: "BKP AI uses PostgreSQL to store project state.", source: "Architecture note", providerId: "extractor", modelId: "extractor-model", externalSharingConsent: true };
    const unauthenticated = await app.inject({ method: "POST", url, payload });
    const noConsent = await app.inject({ method: "POST", url, headers: { cookie }, payload: { ...payload, externalSharingConsent: false } });
    const crossUser = await app.inject({ method: "POST", url, headers: { cookie: otherCookie }, payload });
    expect([unauthenticated.statusCode, noConsent.statusCode, crossUser.statusCode]).toEqual([401, 400, 404]);
    expect(calls).toBe(0);

    const extracted = await app.inject({ method: "POST", url, headers: { cookie }, payload });
    expect(extracted.statusCode).toBe(200);
    expect(extracted.json().proposals).toMatchObject({ source: "Architecture note", status: "proposed", entities: [{ name: "BKP AI" }, { name: "PostgreSQL" }], relationships: [{ fromEntity: 0, toEntity: 1, relationshipType: "uses" }], usage: { inputTokens: 43, outputTokens: 21, totalTokens: 64 } });
    expect(sentSource).toBe(payload.content);
    expect((await app.inject({ method: "GET", url: `/api/v1/projects/${project.id}/graph`, headers: { cookie } })).json().entities).toEqual([]);

    const accepted = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/graph/entities`, headers: { cookie }, payload: { ...extracted.json().proposals.entities[0], source: extracted.json().proposals.source } });
    expect(accepted.json().entity.status).toBe("confirmed");
    expect((await app.inject({ method: "GET", url: `/api/v1/projects/${project.id}/graph`, headers: { cookie } })).json().entities).toHaveLength(1);
  });

  it("enforces reviewable memory lifecycle and irreversible decision history", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "lifecycle@example.com");
    const project = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Lifecycle" } })).json().project;
    const memory = (await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie }, payload: { content: "Current confirmed fact", source: "Owner review" } })).json().memory;
    const disputed = await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "disputed" } });
    expect(disputed.json().memory.events.map((event: { type: string }) => event.type)).toEqual(["created", "disputed"]);
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "superseded" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "disputed" } })).statusCode).toBe(409);
    const decisions = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie }, payload: { statement: "Use the confirmed release path", context: "Pilot", options: ["A", "B"], selectedOption: "A", reasoning: "Owner selected A", assumptions: "Capacity holds", risks: "Schedule can slip", expectedConsequences: "Release is ready", expectedReviewAt: null, evidenceMemoryIds: [] } });
    const decisionId = decisions.json().decision.id as string;
    await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${decisionId}/status`, headers: { cookie }, payload: { status: "approved" } });
    await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${decisionId}/status`, headers: { cookie }, payload: { status: "superseded" } });
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${decisionId}/status`, headers: { cookie }, payload: { status: "approved" } })).statusCode).toBe(409);
  });

  it("lists registered providers and their models", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "catalog@example.com");
    const response = await app.inject({ url: "/api/v1/providers", headers: { cookie } });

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
    const app = await createConfiguredServer({
      store: new MemoryConversationStore(),
      providers: new ProviderRegistry()
        .register(new MockProvider(0))
        .register(adapter),
      logger: false,
    });
    servers.push(app);

    const { cookie } = await register(app, "gateway@example.com");
    const response = await app.inject({ url: "/api/v1/providers", headers: { cookie } });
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
    const { cookie } = await register(app, "chat@example.com");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      headers: { cookie },
      payload: {},
    });
    const { conversation } = created.json();

    expect(created.statusCode).toBe(201);
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      headers: { cookie },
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
      { url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } },
    );
    expect(history.json().messages.map((message: { role: string }) => message.role))
      .toEqual(["user", "assistant"]);
  });

  it("includes CORS headers on the hijacked chat stream for an allowed origin", async () => {
    const app = await createConfiguredServer({
      store: new MemoryConversationStore(),
      providers: new ProviderRegistry().register(new MockProvider(0)),
      allowedOrigins: ["https://bkp-ai.pages.dev"],
      logger: false,
    });
    servers.push(app);
    const { cookie } = await register(app, "chat-cors@example.com");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      headers: { cookie },
      payload: {},
    });
    const { conversation } = created.json();
    const chatUrl = `/api/v1/conversations/${conversation.id}/messages`;

    const preflight = await app.inject({
      method: "OPTIONS",
      url: chatUrl,
      headers: {
        origin: "https://bkp-ai.pages.dev",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,accept",
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("https://bkp-ai.pages.dev");
    expect(preflight.headers["access-control-allow-credentials"]).toBe("true");

    const disallowedPreflight = await app.inject({
      method: "OPTIONS",
      url: chatUrl,
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,accept",
      },
    });
    expect(disallowedPreflight.headers["access-control-allow-origin"]).toBeUndefined();

    const response = await app.inject({
      method: "POST",
      url: chatUrl,
      headers: { cookie, origin: "https://bkp-ai.pages.dev" },
      payload: { content: "CORS check", providerId: "mock" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.headers["access-control-allow-origin"]).toBe("https://bkp-ai.pages.dev");
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
    expect(String(response.headers["vary"])).toContain("Origin");
    expect(response.body).toContain('"type":"done"');
  });

  it("routes BKP Auto to an available model and explains the choice", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "auto@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      headers: { cookie },
      payload: { content: "Choose a model for me", providerId: "auto" },
    });
    const events = response.body.trim().split("\n\n").map((chunk) => JSON.parse(chunk.slice("data: ".length)));
    expect(events[0]).toMatchObject({ type: "routing", providerId: "mock", modelId: "mock-echo", reason: expect.stringContaining("available model") });
    expect(events.at(-1)).toMatchObject({ type: "done", message: { providerId: "mock", modelId: "mock-echo" } });
  });

  it("preserves manual model selection and never silently falls back from an unavailable model", async () => {
    const selectedModels: string[] = [];
    const adapter: ProviderAdapter = {
      descriptor: { id: "multi", displayName: "Multi Model Test", kind: "mock", description: "deterministic test adapter", defaultModelId: "fast", capabilities: { streaming: true } },
      listModels: async () => [
        { id: "fast", providerId: "multi", displayName: "Fast", capabilities: { streaming: true } },
        { id: "steady", providerId: "multi", displayName: "Steady", capabilities: { streaming: true } },
        { id: "offline", providerId: "multi", displayName: "Offline", capabilities: { streaming: true }, availability: { available: false, reason: "Test model disabled" } },
      ],
      async *streamChat(request) {
        selectedModels.push(request.modelId);
        yield { type: "text_delta", text: `Selected ${request.modelId}` };
        yield { type: "finish", reason: "stop" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(adapter), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "manual-model@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();

    const manual = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Use steady", providerId: "multi", modelId: "steady" } });
    expect(manual.statusCode).toBe(200);
    expect(manual.body).toContain('"modelId":"steady"');
    const unavailable = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Use offline", providerId: "multi", modelId: "offline" } });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().error).toContain("selected model is unavailable");
    const automatic = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Auto choose", providerId: "auto" } });
    const autoEvents = automatic.body.trim().split("\n\n").map((frame) => JSON.parse(frame.slice("data: ".length)));
    expect(autoEvents[0]).toMatchObject({ type: "routing", providerId: "multi", modelId: "fast" });
    expect(selectedModels).toEqual(["steady", "fast"]);
    const history = await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } });
    expect(history.json().messages).toMatchObject([
      { role: "user", content: "Use steady" },
      { role: "assistant", providerId: "multi", modelId: "steady" },
      { role: "user", content: "Auto choose" },
      { role: "assistant", providerId: "multi", modelId: "fast" },
    ]);
  });

  it("persists owned projects, editable memory and continuity, and supplies context to project chats", async () => {
    const observed: Array<{ role: string; content: unknown }> = [];
    const adapter: ProviderAdapter = {
      descriptor: { id: "context-test", displayName: "Context Test", kind: "mock", description: "test adapter", defaultModelId: "context-model", capabilities: { streaming: true } },
      listModels: async () => [{ id: "context-model", providerId: "context-test", displayName: "Context Model", capabilities: { streaming: true } }],
      async *streamChat(request) {
        observed.push(...request.messages.map(({ role, content }) => ({ role, content })));
        yield { type: "text_delta", text: "Context received" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(adapter), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "projects@example.com");
    const { cookie: otherCookie } = await register(app, "other-projects@example.com");

    expect((await app.inject({ url: "/api/v1/projects" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "Unauthenticated" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Spoofed owner", ownerUserId: "00000000-0000-4000-8000-000000000001" } })).statusCode).toBe(400);

    const createdProject = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Launch", description: "Product launch work" } });
    expect(createdProject.statusCode).toBe(201);
    const { project } = createdProject.json();
    expect((await app.inject({ url: "/api/v1/projects", headers: { cookie: otherCookie } })).json().projects).toEqual([]);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories`, headers: { cookie: otherCookie } })).statusCode).toBe(404);

    const sourceConversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: { projectId: project.id } })).json().conversation;
    const otherProject = (await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie: otherCookie }, payload: { name: "Other" } })).json().project;
    const otherConversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: otherCookie }, payload: { projectId: otherProject.id } })).json().conversation;
    const createdMemory = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie }, payload: { content: "Target launch is April", source: "User note", sourceConversationId: sourceConversation.id } });
    const memory = createdMemory.json().memory;
    expect(memory).toMatchObject({ status: "confirmed", sourceConversationId: sourceConversation.id, sources: [{ type: "user_entry", label: "User note" }, { type: "conversation", conversationId: sourceConversation.id }] });
    expect(memory.events).toMatchObject([{ type: "created", status: "confirmed" }]);
    expect((await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie }, payload: { content: "Foreign source", sourceConversationId: otherConversation.id } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/memories`, headers: { cookie: otherCookie }, payload: { content: "Unauthorized memory" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/api/v1/projects/${project.id}/memories/${memory.id}`, headers: { cookie: otherCookie }, payload: { content: "Cross-user edit" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie: otherCookie }, payload: { status: "rejected" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/v1/projects/${project.id}/memories/${memory.id}`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    const editedMemory = await app.inject({ method: "PATCH", url: `/api/v1/projects/${project.id}/memories/${memory.id}`, headers: { cookie }, payload: { content: "Target launch is May" } });
    expect(editedMemory.json().memory).toMatchObject({ content: "Target launch is May", source: "User note" });
    const rejectedMemory = await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "rejected" } });
    expect(rejectedMemory.json().memory).toMatchObject({ status: "rejected", events: [{ type: "created" }, { type: "edited" }, { type: "rejected", status: "rejected" }] });
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories?status=rejected&q=launch`, headers: { cookie } })).json().memories).toHaveLength(1);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories?status=invalid`, headers: { cookie } })).statusCode).toBe(400);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories/export`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories/export` })).statusCode).toBe(401);
    const exported = await app.inject({ url: `/api/v1/projects/${project.id}/memories/export`, headers: { cookie } });
    expect(exported.headers["content-disposition"]).toContain("attachment");
    const exportedMemory = exported.json().memories[0];
    expect(exportedMemory.status).toBe("rejected");
    expect(exportedMemory.sources.some((source: { type: string; label: string }) => source.type === "user_entry" && source.label === "User note")).toBe(true);
    const confirmedMemory = await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "confirmed" } });
    expect(confirmedMemory.json().memory.events.map((event: { type: string }) => event.type)).toEqual(["created", "edited", "rejected", "confirmed"]);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/continuity`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/continuity`, headers: { cookie: otherCookie }, payload: { content: "Cross-user overwrite" } })).statusCode).toBe(404);
    const savedContinuity = await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/continuity`, headers: { cookie }, payload: { content: "Next: confirm release criteria.", sourceConversationId: sourceConversation.id } });
    expect(savedContinuity.json().continuity).toMatchObject({ content: "Next: confirm release criteria.", version: 2 });
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/continuity`, headers: { cookie }, payload: { content: "Wrong source", sourceConversationId: otherConversation.id } })).statusCode).toBe(404);
    const continuitySnapshots = await app.inject({ url: `/api/v1/projects/${project.id}/continuity/snapshots`, headers: { cookie } });
    expect(continuitySnapshots.json().snapshots).toEqual([
      expect.objectContaining({ version: 2, content: "Next: confirm release criteria.", sourceConversationId: sourceConversation.id }),
      expect.objectContaining({ version: 1, content: "", sourceConversationId: null }),
    ]);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/continuity/snapshots`, headers: { cookie: otherCookie } })).statusCode).toBe(404);

    const createdConversation = await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: { projectId: project.id } });
    const { conversation } = createdConversation.json();
    expect(conversation.projectId).toBe(project.id);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/decisions` })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie: otherCookie }, payload: { statement: "Cross-user decision" } })).statusCode).toBe(404);
    const invalidDecision = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie }, payload: { statement: "Choose a release date", options: ["April", "May"], selectedOption: "June" } });
    expect(invalidDecision.statusCode).toBe(400);
    const createdDecision = await app.inject({
      method: "POST",
      url: `/api/v1/projects/${project.id}/decisions`,
      headers: { cookie },
      payload: {
        statement: "Choose the release date",
        context: "The launch needs two weeks of customer notice.",
        options: ["April", "May"],
        selectedOption: "May",
        reasoning: "May leaves time for final QA.",
        assumptions: "The vendor handoff arrives by April 10.",
        risks: "A late handoff could reduce test time.",
        expectedConsequences: "Support and customer teams have two weeks to prepare.",
        expectedReviewAt: "2027-04-01T12:00:00.000Z",
        sourceConversationId: conversation.id,
        evidenceMemoryIds: [memory.id],
      },
    });
    expect(createdDecision.statusCode).toBe(201);
    const { decision } = createdDecision.json();
    expect(decision).toMatchObject({ status: "proposed", selectedOption: "May", options: [{ text: "April", selected: false }, { text: "May", selected: true }], evidence: [{ type: "conversation", sourceId: conversation.id }, { type: "memory", sourceId: memory.id }], events: [{ type: "created", status: "proposed" }] });
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie: otherCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/api/v1/projects/${project.id}/decisions/${decision.id}`, headers: { cookie: otherCookie }, payload: { statement: "Unauthorized edit" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${decision.id}/status`, headers: { cookie: otherCookie }, payload: { status: "approved" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions/${decision.id}/outcomes`, headers: { cookie: otherCookie }, payload: { result: "Unauthorized result" } })).statusCode).toBe(404);
    const updatedDecision = await app.inject({ method: "PATCH", url: `/api/v1/projects/${project.id}/decisions/${decision.id}`, headers: { cookie }, payload: { reasoning: "May leaves more time for final QA.", selectedOption: "April" } });
    expect(updatedDecision.json().decision).toMatchObject({ reasoning: "May leaves more time for final QA.", selectedOption: "April", events: [{ type: "created" }, { type: "edited" }] });
    const approvedDecision = await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/decisions/${decision.id}/status`, headers: { cookie }, payload: { status: "approved" } });
    expect(approvedDecision.json().decision.events.at(-1)).toMatchObject({ type: "status_changed", status: "approved" });
    const outcome = await app.inject({ method: "POST", url: `/api/v1/projects/${project.id}/decisions/${decision.id}/outcomes`, headers: { cookie }, payload: { result: "Release completed on April 28.", reviewNotes: "The vendor handoff arrived on time." } });
    expect(outcome.statusCode).toBe(201);
    const finalDecision = (await app.inject({ url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie } })).json().decisions[0];
    expect(finalDecision).toMatchObject({ status: "approved", outcomes: [{ result: "Release completed on April 28.", reviewNotes: "The vendor handoff arrived on time." }], events: [{ type: "created" }, { type: "edited" }, { type: "status_changed" }, { type: "outcome_recorded" }] });
    await sendProjectMessage(app, cookie!, conversation.id, "What should I do next?", "context-test");
    expect(observed[0]).toMatchObject({ role: "system", content: expect.stringContaining("Next: confirm release criteria.") });
    expect(observed[0]?.content).toContain("Target launch is May");

    await app.inject({ method: "PUT", url: `/api/v1/projects/${project.id}/memories/${memory.id}/status`, headers: { cookie }, payload: { status: "rejected" } });
    const followUpConversation = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: { projectId: project.id } })).json().conversation;
    await sendProjectMessage(app, cookie!, followUpConversation.id, "What is saved?", "context-test");
    const followUpSystemMessage = observed.filter((message) => message.role === "system").at(-1);
    expect(followUpSystemMessage?.content).toContain("Next: confirm release criteria.");
    expect(followUpSystemMessage?.content).not.toContain("Target launch is May");

    expect((await app.inject({ method: "DELETE", url: `/api/v1/projects/${project.id}/memories/${memory.id}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await app.inject({ url: `/api/v1/projects/${project.id}/memories`, headers: { cookie } })).json().memories).toEqual([]);
    const decisionAfterMemoryDelete = (await app.inject({ url: `/api/v1/projects/${project.id}/decisions`, headers: { cookie } })).json().decisions[0];
    expect(decisionAfterMemoryDelete.evidence).toContainEqual(expect.objectContaining({ type: "memory", sourceId: null }));
  });

  it("marks provider catalog errors unavailable and rejects manual requests gracefully", async () => {
    const failedAdapter: ProviderAdapter = {
      descriptor: { id: "offline", displayName: "Offline", kind: "vendor", description: "test", defaultModelId: "offline-v1", capabilities: { streaming: true } },
      listModels: async () => { throw new Error("secret provider failure"); },
      async *streamChat() { yield { type: "finish", reason: "stop" }; },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(failedAdapter), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "offline@example.com");
    const catalog = await app.inject({ url: "/api/v1/providers", headers: { cookie } });
    expect(catalog.json().providers[0]).toMatchObject({ availability: { available: false }, models: [] });
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const unavailable = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Hi", providerId: "offline" } });
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json().error).toContain("temporarily unavailable");
    expect(unavailable.body).not.toContain("secret provider failure");
  });

  it("aborts timed-out chat provider requests and returns a safe error without retry", async () => {
    let calls = 0;
    let sawAbort = false;
    const slowAdapter: ProviderAdapter = {
      descriptor: { id: "slow", displayName: "Slow test provider", kind: "vendor", description: "timeout fixture", defaultModelId: "slow-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "slow-v1", providerId: "slow", displayName: "Slow test model", capabilities: { streaming: true } }],
      async *streamChat(_request, signal) {
        calls += 1;
        await new Promise<void>((_resolve, reject) => {
          signal?.addEventListener("abort", () => { sawAbort = true; reject(signal.reason); }, { once: true });
        });
        yield { type: "text_delta", text: "unexpected" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(slowAdapter), providerRequestTimeoutMs: 5, logger: false });
    servers.push(app);
    const { cookie } = await register(app, "provider-timeout@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Wait safely", providerId: "slow" } });
    expect(response.body).toContain('"type":"error"');
    expect(response.body).toContain("The AI response could not be completed");
    expect(response.body).not.toContain("TimeoutError");
    expect(calls).toBe(1);
    expect(sawAbort).toBe(true);
    expect((await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages.map((message: { role: string }) => message.role)).toEqual(["user"]);
  });

  it("redacts credential-shaped provider failures from API logs and stream responses", async () => {
    const syntheticKey = "synthetic-provider-key-should-never-escape";
    const logLines: string[] = [];
    const leakingAdapter: ProviderAdapter = {
      descriptor: { id: "key-test", displayName: "Key test provider", kind: "vendor", description: "redaction fixture", defaultModelId: "key-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "key-v1", providerId: "key-test", displayName: "Key model", capabilities: { streaming: true } }],
      async *streamChat() { throw new Error(`authentication rejected ${syntheticKey}`); },
    };
    const app = await createConfiguredServer({
      store: new MemoryConversationStore(),
      providers: new ProviderRegistry().register(leakingAdapter),
      logger: { level: "error", stream: { write: (chunk: string) => { logLines.push(chunk); } } },
    });
    servers.push(app);
    const { cookie } = await register(app, "provider-redaction@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Hi", providerId: "key-test" } });
    expect(response.body).toContain("The AI response could not be completed");
    expect(response.body).not.toContain(syntheticKey);
    expect(logLines.join("\n")).not.toContain(syntheticKey);
  });

  it("does not persist an empty assistant message from a malformed provider stream", async () => {
    const emptyAdapter: ProviderAdapter = {
      descriptor: { id: "empty-test", displayName: "Empty test provider", kind: "vendor", description: "empty stream fixture", defaultModelId: "empty-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "empty-v1", providerId: "empty-test", displayName: "Empty model", capabilities: { streaming: true } }],
      async *streamChat() { yield { type: "finish", reason: "stop" }; },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(emptyAdapter), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "empty-provider@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Hi", providerId: "empty-test" } });
    expect(response.body).toContain('"type":"error"');
    expect((await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages.map((message: { role: string }) => message.role)).toEqual(["user"]);
  });

  it("rejects malformed, oversized, and unavailable-provider requests", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "invalid@example.com");
    const { conversation } = (
      await app.inject({
        method: "POST",
        url: "/api/v1/conversations",
        headers: { cookie },
        payload: {},
      })
    ).json();

    const invalidMessage = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      headers: { cookie },
      payload: { content: "  ", providerId: "mock" },
    });
    const oversizedMessage = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      headers: { cookie },
      payload: { content: "x".repeat(12_001), providerId: "mock" },
    });
    const unavailableProvider = await app.inject({
      method: "POST",
      url: `/api/v1/conversations/${conversation.id}/messages`,
      headers: { cookie },
      payload: { content: "Hello", providerId: "not-registered" },
    });

    expect(invalidMessage.statusCode).toBe(400);
    expect(oversizedMessage.statusCode).toBe(400);
    expect(unavailableProvider.statusCode).toBe(503);
  });

  it("returns not found for missing conversations", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "missing@example.com");
    const response = await app.inject(
      { url: "/api/v1/conversations/00000000-0000-4000-8000-000000000000/messages", headers: { cookie } },
    );

    expect(response.statusCode).toBe(404);
  });

  it("rejects unauthenticated API requests and supports login/logout", async () => {
    const app = await createTestServer();
    expect((await app.inject("/api/v1/providers")).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/v1/conversations", payload: {} })).statusCode).toBe(401);
    const { response, cookie } = await register(app, "auth@example.com");
    expect(response.statusCode).toBe(201);
    expect(cookie).toBeDefined();
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie } })).json().user.email).toBe("auth@example.com");
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "AUTH@example.com", password: "correct horse battery staple" } });
    expect(login.statusCode).toBe(200);
    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie } });
    expect(logout.statusCode).toBe(204);
    expect((await app.inject({ url: "/api/v1/auth/me", headers: { cookie } })).statusCode).toBe(401);
  });

  it("validates registration and returns the same safe login error for unknown users and wrong passwords", async () => {
    const app = await createTestServer();
    const invalidEmail = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "not-an-email", password: "correct horse battery staple" } });
    const invalidPassword = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "valid@example.com", password: "short" } });
    await register(app, "known@example.com");
    const unknownUser = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "unknown@example.com", password: "correct horse battery staple" } });
    const wrongPassword = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { email: "known@example.com", password: "incorrect horse battery staple" } });
    expect(invalidEmail.statusCode).toBe(400);
    expect(invalidPassword.statusCode).toBe(400);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.json()).toEqual(wrongPassword.json());
  });

  it("rejects state-changing requests from an untrusted browser origin", async () => {
    const app = await createTestServer();
    const { cookie } = await register(app, "origin@example.com");
    const response = await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie, origin: "https://attacker.example" }, payload: {} });
    expect(response.statusCode).toBe(403);
    const registration = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin: "https://attacker.example" }, payload: { email: "forged@example.com", password: "correct horse battery staple" } });
    expect(registration.statusCode).toBe(403);
  });

  it("requires explicit CORS origins in production instead of inheriting localhost defaults", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousCorsOrigins = process.env.CORS_ORIGINS;
    process.env.NODE_ENV = "production";
    delete process.env.CORS_ORIGINS;
    try {
      await expect(buildServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(new MockProvider(0)), logger: false })).rejects.toThrow("Production requires explicit CORS_ORIGINS");
      process.env.CORS_ORIGINS = "http://web.example.com";
      await expect(buildServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(new MockProvider(0)), logger: false })).rejects.toThrow("exact HTTPS origins");
      process.env.CORS_ORIGINS = "*";
      await expect(buildServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(new MockProvider(0)), logger: false })).rejects.toThrow("exact HTTPS origins");
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousCorsOrigins === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = previousCorsOrigins;
    }
  });

  it("requires a trusted Origin on every production state-changing request", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousCorsOrigins = process.env.CORS_ORIGINS;
    const previousAppOrigin = process.env.APP_ORIGIN;
    process.env.NODE_ENV = "production";
    process.env.CORS_ORIGINS = "https://app.example.com";
    process.env.APP_ORIGIN = "https://app.example.com";
    try {
      const store = new MemoryConversationStore();
      const user = await store.createUser("csrf@example.com", "test password hash");
      const verification = newSessionToken();
      await store.createAuthToken(user.id, hashSessionToken(verification), "email_verification", new Date(Date.now() + 60_000));
      await store.verifyEmailToken(hashSessionToken(verification), new Date());
      const token = newSessionToken();
      await store.createSession(user.id, hashSessionToken(token), new Date(Date.now() + 60_000));
      const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
      servers.push(app);
      const cookie = sessionCookie(token, true).split(";")[0];
      const noOrigin = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie }, payload: { name: "Missing Origin" } });
      const foreignOrigin = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie, origin: "https://attacker.example" }, payload: { name: "Foreign Origin" } });
      const trustedOrigin = await app.inject({ method: "POST", url: "/api/v1/projects", headers: { cookie, origin: "https://app.example.com" }, payload: { name: "Trusted Origin" } });
      const blockedRegistration = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "blocked@example.com", password: "correct horse battery staple" } });
      const registration = await app.inject({ method: "POST", url: "/api/v1/auth/register", headers: { origin: "https://app.example.com" }, payload: { email: "secure-cookie@example.com", password: "correct horse battery staple" } });
      const verifyToken = deliveredToken("secure-cookie@example.com", "Verify");
      await app.inject({ method: "POST", url: "/api/v1/auth/verify-email", headers: { origin: "https://app.example.com" }, payload: { token: verifyToken } });
      const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", headers: { origin: "https://app.example.com" }, payload: { email: "secure-cookie@example.com", password: "correct horse battery staple" } });
      const registeredCookieHeader = login.headers["set-cookie"];
      const registeredCookie = typeof registeredCookieHeader === "string" ? registeredCookieHeader.split(";")[0] : "";
      const blockedLogout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie: registeredCookie } });
      const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie: registeredCookie, origin: "https://app.example.com" } });
      expect(noOrigin.statusCode).toBe(403);
      expect(foreignOrigin.statusCode).toBe(403);
      expect(trustedOrigin.statusCode).toBe(201);
      expect(blockedRegistration.statusCode).toBe(403);
      expect(registration.statusCode).toBe(201);
      expect(registeredCookieHeader).toContain("HttpOnly");
      expect(registeredCookieHeader).toContain("SameSite=None");
      expect(registeredCookieHeader).toContain("Secure");
      expect(blockedLogout.statusCode).toBe(403);
      expect(logout.statusCode).toBe(204);
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      if (previousCorsOrigins === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = previousCorsOrigins;
      if (previousAppOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = previousAppOrigin;
    }
  });

  it("isolates conversations between accounts", async () => {
    const app = await createTestServer();
    const { cookie: aliceCookie } = await register(app, "alice@example.com");
    const { cookie: bobCookie } = await register(app, "bob@example.com");
    const created = await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie: aliceCookie }, payload: {} });
    const conversationId = created.json().conversation.id;
    expect((await app.inject({ url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: bobCookie } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: bobCookie }, payload: { content: "private", providerId: "mock" } })).statusCode).toBe(404);
    expect((await app.inject({ url: `/api/v1/conversations/${conversationId}/messages`, headers: { cookie: aliceCookie } })).json().messages).toEqual([]);
  });

  it("rejects duplicate accounts and short passwords", async () => {
    const app = await createTestServer();
    await register(app, "duplicate@example.com");
    expect((await register(app, "duplicate@example.com")).response.statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "short@example.com", password: "short" } })).statusCode).toBe(400);
  });

  it("rejects expired sessions on protected project endpoints", async () => {
    const store = new MemoryConversationStore();
    const user = await store.createUser("expired@example.com", "test password hash");
    const token = newSessionToken();
    await store.createSession(user.id, hashSessionToken(token), new Date(Date.now() - 1));
    const app = await createConfiguredServer({ store, providers: new ProviderRegistry().register(new MockProvider(0)), logger: false });
    servers.push(app);

    const response = await app.inject({ url: "/api/v1/projects", headers: { cookie: sessionCookie(token, false) } });
    expect(response.statusCode).toBe(401);
    expect((await app.inject({ url: "/api/v1/projects", headers: { cookie: "bkp_session=invalid-token" } })).statusCode).toBe(401);
  });

  it("explains eligible models and routing selection without generating", async () => {
    const adapter: ProviderAdapter = {
      descriptor: { id: "preview-provider", displayName: "Preview Provider", kind: "mock", description: "test", defaultModelId: "preview-model", capabilities: { streaming: true } },
      listModels: async () => [{ id: "preview-model", providerId: "preview-provider", displayName: "Preview Model", capabilities: { streaming: true } }],
      async *streamChat() { yield { type: "finish", reason: "stop" }; },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(adapter), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "routing-preview@example.com");
    const response = await app.inject({ url: "/api/v1/routing/preview?providerId=auto", headers: { cookie } });

    expect(response.statusCode).toBe(200);
    expect(response.json().selected).toMatchObject({ providerId: "preview-provider", modelId: "preview-model", reason: expect.stringContaining("available model") });
    expect(response.json().providers).toHaveLength(1);
    expect(response.json().providers[0].provider.id).toBe("preview-provider");
    expect(response.json().providers[0].models[0].id).toBe("preview-model");
  });

  it("falls back to the next available model in Auto mode when fallback is enabled", async () => {
    const attempts: string[] = [];
    const failing: ProviderAdapter = {
      descriptor: { id: "failing-fb", displayName: "Failing", kind: "vendor", description: "test", defaultModelId: "failing-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "failing-v1", providerId: "failing-fb", displayName: "Failing Model", capabilities: { streaming: true } }],
      async *streamChat() {
        attempts.push("failing");
        throw new Error("Provider timed out");
      },
    };
    const working: ProviderAdapter = {
      descriptor: { id: "working-fb", displayName: "Working", kind: "vendor", description: "test", defaultModelId: "working-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "working-v1", providerId: "working-fb", displayName: "Working Model", capabilities: { streaming: true } }],
      async *streamChat() {
        attempts.push("working");
        yield { type: "text_delta", text: "Fallback worked" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(failing).register(working), fallbackEnabled: true, logger: false });
    servers.push(app);
    const { cookie } = await register(app, "fallback-enabled@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "Try fallback", providerId: "auto" } });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Fallback worked");
    expect(attempts).toEqual(["failing", "working"]);
    const history = (await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages;
    expect(history).toHaveLength(2);
    expect(history.at(-1).providerId).toBe("working-fb");
  });

  it("does not fall back by default when the selected Auto provider fails", async () => {
    const attempts: string[] = [];
    const failing: ProviderAdapter = {
      descriptor: { id: "failing-default", displayName: "Failing Default", kind: "vendor", description: "test", defaultModelId: "failing-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "failing-v1", providerId: "failing-default", displayName: "Failing Model", capabilities: { streaming: true } }],
      async *streamChat() {
        attempts.push("failing");
        throw new Error("Provider timed out");
      },
    };
    const working: ProviderAdapter = {
      descriptor: { id: "working-default", displayName: "Working Default", kind: "vendor", description: "test", defaultModelId: "working-v1", capabilities: { streaming: true } },
      listModels: async () => [{ id: "working-v1", providerId: "working-default", displayName: "Working Model", capabilities: { streaming: true } }],
      async *streamChat() {
        attempts.push("working");
        yield { type: "text_delta", text: "Should not run" };
        yield { type: "finish", reason: "stop" };
      },
    };
    const app = await createConfiguredServer({ store: new MemoryConversationStore(), providers: new ProviderRegistry().register(failing).register(working), logger: false });
    servers.push(app);
    const { cookie } = await register(app, "no-fallback@example.com");
    const { conversation } = (await app.inject({ method: "POST", url: "/api/v1/conversations", headers: { cookie }, payload: {} })).json();
    const response = await app.inject({ method: "POST", url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie }, payload: { content: "No fallback", providerId: "auto" } });

    expect(response.body).toContain("The AI response could not be completed");
    expect(attempts).toEqual(["failing"]);
    const history = (await app.inject({ url: `/api/v1/conversations/${conversation.id}/messages`, headers: { cookie } })).json().messages;
    expect(history.map((message: { role: string }) => message.role)).toEqual(["user"]);
  });
});
