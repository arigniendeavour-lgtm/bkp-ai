import type {
  ChatMessage,
  ConversationSummary,
  MessageContent,
} from "@bkp-ai/shared";
import { randomUUID } from "node:crypto";

export interface NewMessage {
  conversationId: string;
  role: "user" | "assistant";
  content: MessageContent;
  providerId?: string | null;
  modelId?: string | null;
}

export interface ConversationStore {
  createConversation(title?: string): Promise<ConversationSummary>;
  getConversation(id: string): Promise<ConversationSummary | undefined>;
  listMessages(conversationId: string): Promise<ChatMessage[]>;
  addMessage(message: ChatMessage): Promise<ChatMessage>;
  close?(): Promise<void>;
}

export function createChatMessage(input: NewMessage): ChatMessage {
  return {
    id: randomUUID(),
    conversationId: input.conversationId,
    role: input.role,
    content: input.content,
    providerId: input.providerId ?? null,
    modelId: input.modelId ?? null,
    createdAt: new Date().toISOString(),
  };
}
