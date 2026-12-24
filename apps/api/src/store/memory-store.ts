import type { ChatMessage, ConversationSummary } from "@bkp-ai/shared";
import { randomUUID } from "node:crypto";
import { createChatMessage } from "./conversation-store.js";
import type { ConversationStore, NewMessage } from "./conversation-store.js";

export class MemoryConversationStore implements ConversationStore {
  private readonly conversations = new Map<string, ConversationSummary>();
  private readonly messages = new Map<string, ChatMessage[]>();

  async createConversation(title = "New Chat"): Promise<ConversationSummary> {
    const now = new Date().toISOString();
    const conversation = {
      id: randomUUID(),
      title,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conversation.id, conversation);
    this.messages.set(conversation.id, []);
    return conversation;
  }

  async getConversation(id: string): Promise<ConversationSummary | undefined> {
    return this.conversations.get(id);
  }

  async listMessages(conversationId: string): Promise<ChatMessage[]> {
    return [...(this.messages.get(conversationId) ?? [])];
  }

  async addMessage(message: ChatMessage): Promise<ChatMessage> {
    const conversation = this.conversations.get(message.conversationId);
    const conversationMessages = this.messages.get(message.conversationId);
    if (!conversation || !conversationMessages) {
      throw new Error("Cannot add a message to a missing conversation");
    }

    conversationMessages.push(message);
    conversation.updatedAt = message.createdAt;
    return message;
  }

  async addUserMessage(input: NewMessage): Promise<ChatMessage> {
    const message = createChatMessage(input);
    await this.addMessage(message);
    return message;
  }
}
