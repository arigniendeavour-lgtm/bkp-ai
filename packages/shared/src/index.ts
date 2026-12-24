export type ProviderKind = "vendor" | "gateway" | "local" | "mock";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export type MessageContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; url: string; detail?: "low" | "high" | "auto" };

export type MessageContent = string | MessageContentPart[];

export interface NormalizedMessage {
  role: ChatRole;
  content: MessageContent;
  name?: string;
  toolCallId?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage extends NormalizedMessage {
  id: string;
  conversationId: string;
  createdAt: string;
  providerId: string | null;
  modelId: string | null;
}

export interface ProviderCapabilities {
  streaming: boolean;
  tools?: boolean;
  images?: boolean;
  jsonMode?: boolean;
  audio?: boolean;
  embeddings?: boolean;
}

export interface ProviderDescriptor {
  id: string;
  displayName: string;
  kind: ProviderKind;
  description: string;
  defaultModelId: string;
  capabilities: ProviderCapabilities;
  extensions?: Record<string, unknown>;
}

export interface ModelDescriptor {
  id: string;
  providerId: string;
  displayName: string;
  capabilities?: Partial<ProviderCapabilities>;
  contextWindow?: number;
  extensions?: Record<string, unknown>;
}

export interface ProviderCatalogEntry {
  provider: ProviderDescriptor;
  models: ModelDescriptor[];
}

export interface ListProvidersResponse {
  providers: ProviderCatalogEntry[];
}

export interface CreateConversationRequest {
  title?: string;
}

export interface CreateConversationResponse {
  conversation: ConversationSummary;
}

export interface ConversationHistoryResponse {
  messages: ChatMessage[];
}

export interface SendMessageRequest {
  content: string;
  providerId: string;
  modelId?: string;
}

export type ChatStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; message: string };
