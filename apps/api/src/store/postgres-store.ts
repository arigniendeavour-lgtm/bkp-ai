import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import type {
  ChatMessage,
  ConversationSummary,
} from "@bkp-ai/shared";
import * as schema from "../db/schema.js";
import { conversations, messages } from "../db/schema.js";
import type { ConversationStore } from "./conversation-store.js";

type Database = PostgresJsDatabase<typeof schema>;

function toConversationSummary(row: typeof conversations.$inferSelect): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toChatMessage(row: typeof messages.$inferSelect): ChatMessage {
  if (row.role !== "user" && row.role !== "assistant") {
    throw new Error(`Unsupported stored chat role "${row.role}"`);
  }

  return {
    id: String(row.id),
    conversationId: row.conversationId,
    role: row.role,
    content: row.content,
    providerId: row.providerId,
    modelId: row.modelId,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresConversationStore implements ConversationStore {
  constructor(private readonly db: Database) {}

  async createConversation(title = "New Chat"): Promise<ConversationSummary> {
    const [row] = await this.db
      .insert(conversations)
      .values({ id: randomUUID(), title })
      .returning();
    return toConversationSummary(row);
  }

  async getConversation(id: string): Promise<ConversationSummary | undefined> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    return row ? toConversationSummary(row) : undefined;
  }

  async listMessages(conversationId: string): Promise<ChatMessage[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.id));
    return rows.map(toChatMessage);
  }

  async addMessage(message: ChatMessage): Promise<ChatMessage> {
    const [row] = await this.db.insert(messages).values({
      id: message.id,
      conversationId: message.conversationId,
      role: message.role,
      content: message.content,
      providerId: message.providerId,
      modelId: message.modelId,
      createdAt: new Date(message.createdAt),
    }).returning();
    if (!row) {
      throw new Error("Failed to persist chat message");
    }
    await this.db
      .update(conversations)
      .set({ updatedAt: new Date(message.createdAt) })
      .where(eq(conversations.id, message.conversationId));
    return toChatMessage(row);
  }
}

export async function connectPostgresStore(databaseUrl: string): Promise<{
  store: PostgresConversationStore;
  close: () => Promise<void>;
}> {
  const client = postgres(databaseUrl, { max: 10 });
  try {
    await client`select 1`;
  } catch (error) {
    await client.end();
    throw error;
  }
  return {
    store: new PostgresConversationStore(drizzle(client, { schema })),
    close: () => client.end(),
  };
}
