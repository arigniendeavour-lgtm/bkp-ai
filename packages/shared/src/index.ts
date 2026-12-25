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
  projectId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export type ProjectContextItemKind = "objective" | "continuity" | "memory" | "decision" | "graph_entity" | "graph_relationship" | "conversation" | "current_prompt";

export interface ProjectContextItem {
  id: string;
  kind: ProjectContextItemKind;
  label: string;
  text: string;
  source: string;
  status: string;
  sensitivity: "general" | "sensitive";
  updatedAt: string;
  inclusionReason: string;
}

export interface ProjectContextPreview {
  projectId: string | null;
  providerId: string;
  modelId: string;
  contextHash: string;
  messages: NormalizedMessage[];
  items: ProjectContextItem[];
  availableItems: ProjectContextItem[];
  excludedCategories: string[];
  approximateTokens: number;
}

export interface ProjectMemory {
  id: string;
  projectId: string;
  content: string;
  source: string;
  sourceConversationId: string | null;
  status: ProjectMemoryStatus;
  sensitivity: "general" | "sensitive";
  sources: ProjectMemorySource[];
  events: ProjectMemoryEvent[];
  createdAt: string;
  updatedAt: string;
}

export type ProjectMemoryStatus = "proposed" | "confirmed" | "disputed" | "superseded" | "expired" | "archived" | "rejected";

export interface ProjectMemorySource {
  type: "user_entry" | "conversation";
  label: string;
  conversationId: string | null;
  createdAt: string;
}

export interface ProjectMemoryEvent {
  id: string;
  type: "created" | "edited" | "proposed" | "confirmed" | "rejected" | "disputed" | "superseded" | "expired" | "archived";
  status: ProjectMemoryStatus;
  createdAt: string;
}

export type DecisionStatus = "proposed" | "approved" | "superseded" | "reversed" | "completed";

export interface DecisionOption {
  id: string;
  text: string;
  selected: boolean;
}

export interface DecisionEvidence {
  type: "conversation" | "memory";
  sourceId: string | null;
  createdAt: string;
}

export interface DecisionEvent {
  id: string;
  type: "created" | "edited" | "status_changed" | "outcome_recorded";
  status: DecisionStatus;
  createdAt: string;
}

export interface DecisionOutcome {
  id: string;
  result: string;
  reviewNotes: string;
  createdAt: string;
}

export interface ProjectDecision {
  id: string;
  projectId: string;
  statement: string;
  context: string;
  options: DecisionOption[];
  selectedOption: string | null;
  reasoning: string;
  assumptions: string;
  risks: string;
  expectedConsequences: string;
  expectedReviewAt: string | null;
  status: DecisionStatus;
  supersedesDecisionId: string | null;
  sensitivity: "general" | "sensitive";
  evidence: DecisionEvidence[];
  outcomes: DecisionOutcome[];
  events: DecisionEvent[];
  createdAt: string;
  updatedAt: string;
}

export type CouncilRunStatus = "completed" | "partial" | "failed";
export type CouncilContributionStatus = "completed" | "failed";

export interface ProviderUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface CouncilContribution {
  id: string;
  providerId: string;
  providerName: string;
  modelId: string;
  modelName: string;
  status: CouncilContributionStatus;
  response: string | null;
  error: string | null;
  usage?: ProviderUsage;
  createdAt: string;
}

export interface CouncilRun {
  id: string;
  question: string;
  status: CouncilRunStatus;
  contributions: CouncilContribution[];
  synthesisProviderId: string | null;
  synthesisModelId: string | null;
  synthesis: string | null;
  synthesisError: string | null;
  synthesisUsage?: ProviderUsage;
  createdAt: string;
}

export type GraphRecordStatus = "confirmed" | "rejected";

export interface KnowledgeEntity {
  id: string;
  projectId: string;
  name: string;
  entityType: string;
  description: string;
  source: string;
  status: GraphRecordStatus;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeRelationship {
  id: string;
  projectId: string;
  fromEntityId: string;
  toEntityId: string;
  relationshipType: string;
  description: string;
  source: string;
  status: GraphRecordStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectKnowledgeGraph {
  entities: KnowledgeEntity[];
  relationships: KnowledgeRelationship[];
}

export interface ProjectContinuity {
  projectId: string;
  content: string;
  version: number;
  updatedAt: string;
}

export interface ProjectContinuitySnapshot {
  id: string;
  projectId: string;
  content: string;
  version: number;
  sourceConversationId: string | null;
  createdAt: string;
}

export interface ChatMessage extends NormalizedMessage {
  id: string;
  conversationId: string;
  createdAt: string;
  providerId: string | null;
  modelId: string | null;
  contextItemIds: string[];
  usage?: ProviderUsage;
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
  availability?: ModelAvailability;
}

export interface ModelAvailability {
  available: boolean;
  reason?: string;
}

export interface ModelDescriptor {
  id: string;
  providerId: string;
  displayName: string;
  capabilities?: Partial<ProviderCapabilities>;
  contextWindow?: number;
  extensions?: Record<string, unknown>;
  availability?: ModelAvailability;
}

export interface ProviderCatalogEntry {
  provider: ProviderDescriptor;
  models: ModelDescriptor[];
  availability?: ModelAvailability;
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
  contextHash?: string;
  excludedItemIds?: string[];
  includedSensitiveItemIds?: string[];
}

export type ChatStreamEvent =
  | { type: "routing"; providerId: string; modelId: string; reason: string }
  | { type: "delta"; text: string }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; message: string };
