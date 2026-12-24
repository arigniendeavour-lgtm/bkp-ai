import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z } from "zod";
import type { ChatMessage, ChatStreamEvent } from "@bkp-ai/shared";
import type { ProviderRegistry } from "@bkp-ai/ai-core";
import type { FastifyError } from "fastify";
import {
  createChatMessage,
} from "./store/conversation-store.js";
import type { ConversationStore } from "./store/conversation-store.js";

const createConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

const sendMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(12_000),
    providerId: z.string().trim().min(1).max(100),
    modelId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export interface ServerOptions {
  store: ConversationStore;
  providers: ProviderRegistry;
  allowedOrigins?: string[];
  logger?: boolean;
}

function sendStreamEvent(
  response: NodeJS.WritableStream,
  event: ChatStreamEvent,
): void {
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

export async function buildServer({
  store,
  providers,
  logger = true,
  allowedOrigins = (process.env.CORS_ORIGINS ??
    "http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
}: ServerOptions) {
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
  });

  await app.register(helmet);
  await app.register(cors, { origin: allowedOrigins });
  await app.register(rateLimit, { max: 60, timeWindow: "1 minute" });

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

  app.get("/api/v1/providers", async () => ({
    providers: await providers.listCatalog(),
  }));

  app.post("/api/v1/conversations", async (request, reply) => {
    const parsed = createConversationSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid conversation details" });
    }

    const conversation = await store.createConversation(parsed.data.title);
    return reply.code(201).send({ conversation });
  });

  app.get<{ Params: { conversationId: string } }>(
    "/api/v1/conversations/:conversationId/messages",
    async (request, reply) => {
      const conversation = await store.getConversation(
        request.params.conversationId,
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
      );
      if (!conversation) {
        return reply.code(404).send({ error: "Conversation not found" });
      }

      const adapter = providers.get(parsed.data.providerId);
      if (!adapter) {
        return reply.code(400).send({ error: "Provider is not available" });
      }

      const modelId = parsed.data.modelId ?? adapter.descriptor.defaultModelId;
      const models = await adapter.listModels();
      if (!models.some((model) => model.id === modelId)) {
        return reply.code(400).send({ error: "Model is not available" });
      }

      const userMessage = createChatMessage({
        conversationId: conversation.id,
        role: "user",
        content: parsed.data.content,
      });
      await store.addMessage(userMessage);
      const history = await store.listMessages(conversation.id);
      const abortController = new AbortController();
      const response = reply.raw;
      const abortOnDisconnect = () => {
        if (!response.writableEnded) {
          abortController.abort();
        }
      };

      reply.hijack();
      response.on("close", abortOnDisconnect);
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      response.flushHeaders();

      let assistantContent = "";
      try {
        for await (const event of adapter.streamChat(
          { modelId, messages: history },
          abortController.signal,
        )) {
          if (event.type === "text_delta") {
            assistantContent += event.text;
            sendStreamEvent(response, { type: "delta", text: event.text });
          }
        }

        const draftAssistantMessage: ChatMessage = createChatMessage({
          conversationId: conversation.id,
          role: "assistant",
          content: assistantContent,
          providerId: adapter.descriptor.id,
          modelId,
        });
        const assistantMessage = await store.addMessage(draftAssistantMessage);
        sendStreamEvent(response, { type: "done", message: assistantMessage });
      } catch (error) {
        request.log.error(
          {
            providerId: adapter.descriptor.id,
            errorName: error instanceof Error ? error.name : "UnknownError",
          },
          "Provider stream failed",
        );
        if (!abortController.signal.aborted) {
          sendStreamEvent(response, {
            type: "error",
            message: "The AI response could not be completed.",
          });
        }
      } finally {
        response.off("close", abortOnDisconnect);
        response.end();
      }
    },
  );

  return app;
}
