import type {
  ChatMessage,
  CouncilRun,
  KnowledgeEntity,
  KnowledgeRelationship,
  GraphRecordStatus,
  ConversationSummary,
  DecisionOutcome,
  DecisionStatus,
  ProjectDecision,
  MessageContent,
  ProjectContinuity,
  ProjectContinuitySnapshot,
  ProjectMemoryStatus,
  ProjectMemory,
  ProjectSummary,
} from "@bkp-ai/shared";
import { randomUUID } from "node:crypto";

export interface NewMessage {
  conversationId: string;
  role: "user" | "assistant";
  content: MessageContent;
  providerId?: string | null;
  modelId?: string | null;
  contextItemIds?: string[];
  usage?: ChatMessage["usage"];
}

export interface ProjectMemoryFilters {
  status?: ProjectMemoryStatus;
  query?: string;
}

export interface NewDecision {
  statement: string;
  context: string;
  options: string[];
  selectedOption: string | null;
  reasoning: string;
  assumptions: string;
  risks: string;
  expectedConsequences: string;
  expectedReviewAt: string | null;
  sourceConversationId?: string;
  evidenceMemoryIds: string[];
  supersedesDecisionId?: string;
  sensitivity?: "general" | "sensitive";
}

export type DecisionUpdate = Partial<Omit<NewDecision, "options" | "sourceConversationId" | "evidenceMemoryIds">>;

export type NewCouncilRun = Omit<CouncilRun, "id" | "createdAt" | "contributions"> & {
  contributions: Array<Omit<CouncilRun["contributions"][number], "id" | "createdAt">>;
};

export interface NewKnowledgeEntity { name: string; entityType: string; description: string; source: string }
export interface NewKnowledgeRelationship { fromEntityId: string; toEntityId: string; relationshipType: string; description: string; source: string }

export interface ConversationStore {
  createUser(email: string, passwordHash: string, emailVerified?: boolean): Promise<AuthUser>;
  findUserByEmail(email: string): Promise<AuthUser | undefined>;
  createAuthToken(userId: string, tokenHash: string, purpose: AuthTokenPurpose, expiresAt: Date): Promise<void>;
  verifyEmailToken(tokenHash: string, now: Date): Promise<"verified" | "already_verified" | "invalid" | "expired">;
  resetPasswordWithToken(tokenHash: string, passwordHash: string, now: Date): Promise<boolean>;
  createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  getSessionUser(tokenHash: string): Promise<AuthUser | undefined>;
  getSessionUserFromCandidates(tokenHashes: string[]): Promise<AuthUser | undefined>;
  deleteSession(tokenHash: string): Promise<void>;
  createProject(ownerUserId: string, name: string, description?: string): Promise<ProjectSummary>;
  listProjects(ownerUserId: string): Promise<ProjectSummary[]>;
  getProject(id: string, ownerUserId: string): Promise<ProjectSummary | undefined>;
  listProjectMemories(projectId: string, ownerUserId: string, filters?: ProjectMemoryFilters): Promise<ProjectMemory[] | undefined>;
  createProjectMemory(projectId: string, ownerUserId: string, content: string, source?: string, sourceConversationId?: string, initialStatus?: "proposed" | "confirmed", sensitivity?: "general" | "sensitive"): Promise<ProjectMemory | undefined>;
  updateProjectMemory(projectId: string, memoryId: string, ownerUserId: string, content: string): Promise<ProjectMemory | undefined>;
  setProjectMemoryStatus(projectId: string, memoryId: string, ownerUserId: string, status: ProjectMemoryStatus): Promise<ProjectMemory | undefined>;
  deleteProjectMemory(projectId: string, memoryId: string, ownerUserId: string): Promise<boolean>;
  listDecisions(projectId: string, ownerUserId: string): Promise<ProjectDecision[] | undefined>;
  createDecision(projectId: string, ownerUserId: string, input: NewDecision): Promise<ProjectDecision | undefined>;
  updateDecision(projectId: string, decisionId: string, ownerUserId: string, input: DecisionUpdate): Promise<ProjectDecision | undefined>;
  setDecisionStatus(projectId: string, decisionId: string, ownerUserId: string, status: DecisionStatus): Promise<ProjectDecision | undefined>;
  addDecisionOutcome(projectId: string, decisionId: string, ownerUserId: string, result: string, reviewNotes: string): Promise<DecisionOutcome | undefined>;
  createCouncilRun(ownerUserId: string, input: NewCouncilRun): Promise<CouncilRun>;
  listCouncilRuns(ownerUserId: string): Promise<CouncilRun[]>;
  listKnowledgeGraph(projectId: string, ownerUserId: string): Promise<{ entities: KnowledgeEntity[]; relationships: KnowledgeRelationship[] } | undefined>;
  createKnowledgeEntity(projectId: string, ownerUserId: string, input: NewKnowledgeEntity): Promise<KnowledgeEntity | undefined>;
  setKnowledgeEntityStatus(projectId: string, entityId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeEntity | undefined>;
  deleteKnowledgeEntity(projectId: string, entityId: string, ownerUserId: string): Promise<boolean>;
  createKnowledgeRelationship(projectId: string, ownerUserId: string, input: NewKnowledgeRelationship): Promise<KnowledgeRelationship | undefined>;
  setKnowledgeRelationshipStatus(projectId: string, relationshipId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeRelationship | undefined>;
  deleteKnowledgeRelationship(projectId: string, relationshipId: string, ownerUserId: string): Promise<boolean>;
  getProjectContinuity(projectId: string, ownerUserId: string): Promise<ProjectContinuity | undefined>;
  listProjectContinuitySnapshots(projectId: string, ownerUserId: string): Promise<ProjectContinuitySnapshot[] | undefined>;
  saveProjectContinuity(projectId: string, ownerUserId: string, content: string, sourceConversationId?: string): Promise<ProjectContinuity | undefined>;
  createConversation(ownerUserId: string, title?: string, projectId?: string | null): Promise<ConversationSummary>;
  getConversation(id: string, ownerUserId: string): Promise<ConversationSummary | undefined>;
  listMessages(conversationId: string): Promise<ChatMessage[]>;
  addMessage(message: ChatMessage): Promise<ChatMessage>;
  close?(): Promise<void>;
}

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string;
  emailVerified: boolean;
}

export type AuthTokenPurpose = "email_verification" | "password_reset";

export function createChatMessage(input: NewMessage): ChatMessage {
  return {
    id: randomUUID(),
    conversationId: input.conversationId,
    role: input.role,
    content: input.content,
    providerId: input.providerId ?? null,
    modelId: input.modelId ?? null,
    contextItemIds: input.contextItemIds ?? [],
    usage: input.usage,
    createdAt: new Date().toISOString(),
  };
}
