import type { ChatMessage, ConversationSummary, CouncilRun, DecisionEvent, DecisionOutcome, DecisionStatus, GraphRecordStatus, KnowledgeEntity, KnowledgeRelationship, ProjectContinuity, ProjectContinuitySnapshot, ProjectDecision, ProjectMemory, ProjectMemoryEvent, ProjectMemoryStatus, ProjectMemorySource, ProjectSummary } from "@bkp-ai/shared";
import { randomUUID } from "node:crypto";
import { createChatMessage } from "./conversation-store.js";
import type { AuthTokenPurpose, AuthUser, ConversationStore, DecisionUpdate, NewCouncilRun, NewDecision, NewKnowledgeEntity, NewKnowledgeRelationship, NewMessage, ProjectMemoryFilters } from "./conversation-store.js";
import { canTransitionMemory } from "./memory-lifecycle.js";
import { canTransitionDecision } from "./decision-lifecycle.js";

export class MemoryConversationStore implements ConversationStore {
  private readonly users = new Map<string, AuthUser>();
  private readonly userIdsByEmail = new Map<string, string>();
  private readonly sessions = new Map<string, { userId: string; expiresAt: Date }>();
  private readonly authTokens = new Map<string, { userId: string; purpose: AuthTokenPurpose; expiresAt: Date }>();
  private readonly conversations = new Map<string, ConversationSummary & { ownerUserId: string }>();
  private readonly messages = new Map<string, ChatMessage[]>();
  private readonly projects = new Map<string, ProjectSummary & { ownerUserId: string }>();
  private readonly projectMemories = new Map<string, ProjectMemory[]>();
  private readonly projectContinuity = new Map<string, ProjectContinuity>();
  private readonly projectContinuitySnapshots = new Map<string, ProjectContinuitySnapshot[]>();
  private readonly decisions = new Map<string, ProjectDecision[]>();
  private readonly councilRuns = new Map<string, { ownerUserId: string; run: CouncilRun }>();
  private readonly knowledgeEntities = new Map<string, KnowledgeEntity>();
  private readonly knowledgeRelationships = new Map<string, KnowledgeRelationship>();

  async createUser(email: string, passwordHash: string, emailVerified: boolean = false): Promise<AuthUser> {
    if (this.userIdsByEmail.has(email)) throw new Error("Email already registered");
    const user = { id: randomUUID(), email, passwordHash, emailVerified };
    this.users.set(user.id, user);
    this.userIdsByEmail.set(email, user.id);
    return user;
  }

  async findUserByEmail(email: string): Promise<AuthUser | undefined> {
    const id = this.userIdsByEmail.get(email);
    return id ? this.users.get(id) : undefined;
  }

  async createAuthToken(userId: string, tokenHash: string, purpose: AuthTokenPurpose, expiresAt: Date): Promise<void> {
    for (const [hash, token] of this.authTokens) if (token.userId === userId && token.purpose === purpose) this.authTokens.delete(hash);
    this.authTokens.set(tokenHash, { userId, purpose, expiresAt });
  }

  async verifyEmailToken(tokenHash: string, now: Date): Promise<"verified" | "already_verified" | "invalid" | "expired"> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.purpose !== "email_verification") return "invalid";
    const user = this.users.get(token.userId);
    if (!user) { this.authTokens.delete(tokenHash); return "invalid"; }
    if (user.emailVerified) { this.authTokens.delete(tokenHash); return "already_verified"; }
    if (token.expiresAt <= now) { this.authTokens.delete(tokenHash); return "expired"; }
    this.users.set(user.id, { ...user, emailVerified: true });
    this.authTokens.delete(tokenHash);
    return "verified";
  }

  async resetPasswordWithToken(tokenHash: string, passwordHash: string, now: Date): Promise<boolean> {
    const token = this.authTokens.get(tokenHash);
    if (!token || token.purpose !== "password_reset") return false;
    const user = this.users.get(token.userId);
    this.authTokens.delete(tokenHash);
    if (!user || token.expiresAt <= now) return false;
    this.users.set(user.id, { ...user, passwordHash });
    for (const [hash, session] of this.sessions) if (session.userId === user.id) this.sessions.delete(hash);
    for (const [hash, authToken] of this.authTokens) if (authToken.userId === user.id) this.authTokens.delete(hash);
    return true;
  }

  async createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    this.sessions.set(tokenHash, { userId, expiresAt });
  }

  async getSessionUser(tokenHash: string): Promise<AuthUser | undefined> {
    const session = this.sessions.get(tokenHash);
    if (!session) return undefined;
    if (session.expiresAt <= new Date()) {
      this.sessions.delete(tokenHash);
      return undefined;
    }
    return this.users.get(session.userId);
  }

  async getSessionUserFromCandidates(tokenHashes: string[]): Promise<AuthUser | undefined> {
    const now = new Date();
    let bestSession: { userId: string; expiresAt: Date } | undefined;
    let bestUser: AuthUser | undefined;
    for (const tokenHash of tokenHashes) {
      const session = this.sessions.get(tokenHash);
      if (!session) continue;
      if (session.expiresAt <= now) {
        this.sessions.delete(tokenHash);
        continue;
      }
      const user = this.users.get(session.userId);
      if (!user) continue;
      if (!bestSession || session.expiresAt > bestSession.expiresAt) {
        bestSession = session;
        bestUser = user;
      }
    }
    return bestUser;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash);
  }

  async createProject(ownerUserId: string, name: string, description = ""): Promise<ProjectSummary> {
    if (!this.users.has(ownerUserId)) throw new Error("Project owner was not found");
    const now = new Date().toISOString();
    const project = { id: randomUUID(), name, description, createdAt: now, updatedAt: now };
    this.projects.set(project.id, { ...project, ownerUserId });
    this.projectMemories.set(project.id, []);
    this.projectContinuity.set(project.id, { projectId: project.id, content: "", version: 1, updatedAt: now });
    this.projectContinuitySnapshots.set(project.id, [{ id: randomUUID(), projectId: project.id, content: "", version: 1, sourceConversationId: null, createdAt: now }]);
    return project;
  }

  async listProjects(ownerUserId: string): Promise<ProjectSummary[]> {
    return [...this.projects.values()].filter((project) => project.ownerUserId === ownerUserId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(({ ownerUserId: _ownerUserId, ...project }) => project);
  }

  async getProject(id: string, ownerUserId: string): Promise<ProjectSummary | undefined> {
    const project = this.projects.get(id);
    if (!project || project.ownerUserId !== ownerUserId) return undefined;
    const { ownerUserId: _ownerUserId, ...summary } = project;
    return summary;
  }

  async listProjectMemories(projectId: string, ownerUserId: string, filters: ProjectMemoryFilters = {}): Promise<ProjectMemory[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const query = filters.query?.trim().toLocaleLowerCase();
    return (this.projectMemories.get(projectId) ?? [])
      .filter((memory) => !filters.status || memory.status === filters.status)
      .filter((memory) => !query || memory.content.toLowerCase().includes(query)
        || memory.source.toLowerCase().includes(query)
        || memory.sources.some((source) => source.label.toLowerCase().includes(query)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((memory) => ({ ...memory, sources: memory.sources.map((source) => ({ ...source })), events: memory.events.map((event) => ({ ...event })) }));
  }

  async createProjectMemory(projectId: string, ownerUserId: string, content: string, source = "user supplied", sourceConversationId?: string, initialStatus: "proposed" | "confirmed" = "confirmed", sensitivity: "general" | "sensitive" = "general"): Promise<ProjectMemory | undefined> {
    const project = this.projects.get(projectId);
    if (!project || project.ownerUserId !== ownerUserId) return undefined;
    if (sourceConversationId) {
      const conversation = await this.getConversation(sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    const now = new Date().toISOString();
    const sources: ProjectMemorySource[] = [{ type: "user_entry", label: source, conversationId: null, createdAt: now }];
    if (sourceConversationId) sources.push({ type: "conversation", label: "Source conversation", conversationId: sourceConversationId, createdAt: now });
    const createdEvent: ProjectMemoryEvent = { id: randomUUID(), type: "created", status: initialStatus, createdAt: now };
    const memory: ProjectMemory = { id: randomUUID(), projectId, content, source, sourceConversationId: sourceConversationId ?? null, status: initialStatus, sensitivity, sources, events: [createdEvent], createdAt: now, updatedAt: now };
    this.projectMemories.get(projectId)!.push(memory);
    project.updatedAt = now;
    return memory;
  }

  async updateProjectMemory(projectId: string, memoryId: string, ownerUserId: string, content: string): Promise<ProjectMemory | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const memory = this.projectMemories.get(projectId)?.find((entry) => entry.id === memoryId);
    if (!memory) return undefined;
    memory.content = content;
    memory.updatedAt = new Date().toISOString();
    const event: ProjectMemoryEvent = { id: randomUUID(), type: "edited", status: memory.status, createdAt: memory.updatedAt };
    memory.events.push(event);
    return { ...memory, sources: memory.sources.map((source) => ({ ...source })), events: memory.events.map((entry) => ({ ...entry })) };
  }

  async setProjectMemoryStatus(projectId: string, memoryId: string, ownerUserId: string, status: ProjectMemoryStatus): Promise<ProjectMemory | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const memory = this.projectMemories.get(projectId)?.find((entry) => entry.id === memoryId);
    if (!memory) return undefined;
    if (!canTransitionMemory(memory.status, status)) return undefined;
    if (memory.status !== status) {
      memory.status = status;
      memory.updatedAt = new Date().toISOString();
      const event: ProjectMemoryEvent = { id: randomUUID(), type: status, status, createdAt: memory.updatedAt };
      memory.events.push(event);
    }
    return { ...memory, sources: memory.sources.map((source) => ({ ...source })), events: memory.events.map((entry) => ({ ...entry })) };
  }

  async deleteProjectMemory(projectId: string, memoryId: string, ownerUserId: string): Promise<boolean> {
    if (!await this.getProject(projectId, ownerUserId)) return false;
    const memories = this.projectMemories.get(projectId) ?? [];
    const index = memories.findIndex((entry) => entry.id === memoryId);
    if (index < 0) return false;
    memories.splice(index, 1);
    for (const decision of this.decisions.get(projectId) ?? []) {
      decision.evidence = decision.evidence.map((source) => source.type === "memory" && source.sourceId === memoryId ? { ...source, sourceId: null } : source);
    }
    return true;
  }

  async listDecisions(projectId: string, ownerUserId: string): Promise<ProjectDecision[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    return (this.decisions.get(projectId) ?? []).map(cloneDecision);
  }

  async createDecision(projectId: string, ownerUserId: string, input: NewDecision): Promise<ProjectDecision | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    if (input.sourceConversationId) {
      const conversation = await this.getConversation(input.sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    const memories = this.projectMemories.get(projectId) ?? [];
    if (input.evidenceMemoryIds.some((id) => !memories.some((memory) => memory.id === id))) return undefined;
    const superseded = input.supersedesDecisionId ? (this.decisions.get(projectId) ?? []).find((decision) => decision.id === input.supersedesDecisionId && decision.status === "approved") : undefined;
    if (input.supersedesDecisionId && !superseded) return undefined;
    const now = new Date().toISOString();
    if (superseded) {
      superseded.status = "superseded";
      superseded.updatedAt = now;
      superseded.events.push({ id: randomUUID(), type: "status_changed", status: "superseded", createdAt: now });
    }
    const id = randomUUID();
    const event: DecisionEvent = { id: randomUUID(), type: "created", status: "proposed", createdAt: now };
    const decision: ProjectDecision = {
      id,
      projectId,
      statement: input.statement,
      context: input.context,
      options: input.options.map((text) => ({ id: randomUUID(), text, selected: input.selectedOption === text })),
      selectedOption: input.selectedOption,
      reasoning: input.reasoning,
      assumptions: input.assumptions,
      risks: input.risks,
      expectedConsequences: input.expectedConsequences,
      expectedReviewAt: input.expectedReviewAt,
      status: "proposed",
      supersedesDecisionId: superseded?.id ?? null,
      sensitivity: input.sensitivity ?? "general",
      evidence: [
        ...(input.sourceConversationId ? [{ type: "conversation" as const, sourceId: input.sourceConversationId, createdAt: now }] : []),
        ...input.evidenceMemoryIds.map((sourceId) => ({ type: "memory" as const, sourceId, createdAt: now })),
      ],
      outcomes: [],
      events: [event],
      createdAt: now,
      updatedAt: now,
    };
    this.decisions.set(projectId, [...(this.decisions.get(projectId) ?? []), decision]);
    return cloneDecision(decision);
  }

  async updateDecision(projectId: string, decisionId: string, ownerUserId: string, input: DecisionUpdate): Promise<ProjectDecision | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const decision = this.decisions.get(projectId)?.find((entry) => entry.id === decisionId);
    if (!decision) return undefined;
    if (input.selectedOption !== undefined && input.selectedOption !== null && !decision.options.some((option) => option.text === input.selectedOption)) return undefined;
    Object.assign(decision, input);
    decision.options = decision.options.map((option) => ({ ...option, selected: decision.selectedOption === option.text }));
    decision.updatedAt = new Date().toISOString();
    decision.events.push({ id: randomUUID(), type: "edited", status: decision.status, createdAt: decision.updatedAt });
    return cloneDecision(decision);
  }

  async setDecisionStatus(projectId: string, decisionId: string, ownerUserId: string, status: DecisionStatus): Promise<ProjectDecision | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const decision = this.decisions.get(projectId)?.find((entry) => entry.id === decisionId);
    if (!decision) return undefined;
    if (!canTransitionDecision(decision.status, status)) return undefined;
    if (decision.status !== status) {
      decision.status = status;
      decision.updatedAt = new Date().toISOString();
      decision.events.push({ id: randomUUID(), type: "status_changed", status, createdAt: decision.updatedAt });
    }
    return cloneDecision(decision);
  }

  async addDecisionOutcome(projectId: string, decisionId: string, ownerUserId: string, result: string, reviewNotes: string): Promise<DecisionOutcome | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const decision = this.decisions.get(projectId)?.find((entry) => entry.id === decisionId);
    if (!decision) return undefined;
    const now = new Date().toISOString();
    const outcome: DecisionOutcome = { id: randomUUID(), result, reviewNotes, createdAt: now };
    decision.outcomes.push(outcome);
    decision.updatedAt = now;
    decision.events.push({ id: randomUUID(), type: "outcome_recorded", status: decision.status, createdAt: now });
    return { ...outcome };
  }

  async createCouncilRun(ownerUserId: string, input: NewCouncilRun): Promise<CouncilRun> {
    const run: CouncilRun = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      contributions: input.contributions.map((contribution) => ({ ...contribution, id: randomUUID(), createdAt: new Date().toISOString() })),
    };
    this.councilRuns.set(run.id, { ownerUserId, run });
    return structuredClone(run);
  }

  async listCouncilRuns(ownerUserId: string): Promise<CouncilRun[]> {
    return [...this.councilRuns.values()]
      .filter((entry) => entry.ownerUserId === ownerUserId)
      .map((entry) => structuredClone(entry.run))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listKnowledgeGraph(projectId: string, ownerUserId: string): Promise<{ entities: KnowledgeEntity[]; relationships: KnowledgeRelationship[] } | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    return {
      entities: [...this.knowledgeEntities.values()].filter((entry) => entry.projectId === projectId).map((entry) => ({ ...entry })),
      relationships: [...this.knowledgeRelationships.values()].filter((entry) => entry.projectId === projectId).map((entry) => ({ ...entry })),
    };
  }

  async createKnowledgeEntity(projectId: string, ownerUserId: string, input: NewKnowledgeEntity): Promise<KnowledgeEntity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date().toISOString();
    const entity: KnowledgeEntity = { ...input, id: randomUUID(), projectId, status: "confirmed", createdAt: now, updatedAt: now };
    this.knowledgeEntities.set(entity.id, entity);
    return { ...entity };
  }

  async setKnowledgeEntityStatus(projectId: string, entityId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeEntity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const entity = this.knowledgeEntities.get(entityId);
    if (!entity || entity.projectId !== projectId) return undefined;
    entity.status = status;
    entity.updatedAt = new Date().toISOString();
    return { ...entity };
  }

  async deleteKnowledgeEntity(projectId: string, entityId: string, ownerUserId: string): Promise<boolean> {
    if (!await this.getProject(projectId, ownerUserId)) return false;
    const entity = this.knowledgeEntities.get(entityId);
    if (!entity || entity.projectId !== projectId) return false;
    this.knowledgeEntities.delete(entityId);
    for (const [id, relationship] of this.knowledgeRelationships) if (relationship.fromEntityId === entityId || relationship.toEntityId === entityId) this.knowledgeRelationships.delete(id);
    return true;
  }

  async createKnowledgeRelationship(projectId: string, ownerUserId: string, input: NewKnowledgeRelationship): Promise<KnowledgeRelationship | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const from = this.knowledgeEntities.get(input.fromEntityId);
    const to = this.knowledgeEntities.get(input.toEntityId);
    if (!from || !to || from.projectId !== projectId || to.projectId !== projectId) return undefined;
    const now = new Date().toISOString();
    const relationship: KnowledgeRelationship = { ...input, id: randomUUID(), projectId, status: "confirmed", createdAt: now, updatedAt: now };
    this.knowledgeRelationships.set(relationship.id, relationship);
    return { ...relationship };
  }

  async setKnowledgeRelationshipStatus(projectId: string, relationshipId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeRelationship | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const relationship = this.knowledgeRelationships.get(relationshipId);
    if (!relationship || relationship.projectId !== projectId) return undefined;
    relationship.status = status;
    relationship.updatedAt = new Date().toISOString();
    return { ...relationship };
  }

  async deleteKnowledgeRelationship(projectId: string, relationshipId: string, ownerUserId: string): Promise<boolean> {
    if (!await this.getProject(projectId, ownerUserId)) return false;
    const relationship = this.knowledgeRelationships.get(relationshipId);
    if (!relationship || relationship.projectId !== projectId) return false;
    return this.knowledgeRelationships.delete(relationshipId);
  }

  async getProjectContinuity(projectId: string, ownerUserId: string): Promise<ProjectContinuity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    return { ...this.projectContinuity.get(projectId)! };
  }

  async listProjectContinuitySnapshots(projectId: string, ownerUserId: string): Promise<ProjectContinuitySnapshot[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    return (this.projectContinuitySnapshots.get(projectId) ?? []).map((snapshot) => ({ ...snapshot })).sort((a, b) => b.version - a.version);
  }

  async saveProjectContinuity(projectId: string, ownerUserId: string, content: string, sourceConversationId?: string): Promise<ProjectContinuity | undefined> {
    const current = await this.getProjectContinuity(projectId, ownerUserId);
    if (!current) return undefined;
    if (sourceConversationId) {
      const conversation = await this.getConversation(sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    const now = new Date().toISOString();
    const continuity = { projectId, content, version: current.version + 1, updatedAt: now };
    this.projectContinuity.set(projectId, continuity);
    this.projectContinuitySnapshots.set(projectId, [...(this.projectContinuitySnapshots.get(projectId) ?? []), { id: randomUUID(), projectId, content, version: continuity.version, sourceConversationId: sourceConversationId ?? null, createdAt: now }]);
    return { ...continuity };
  }

  async createConversation(ownerUserId: string, title = "New Chat", projectId: string | null = null): Promise<ConversationSummary> {
    if (projectId && !await this.getProject(projectId, ownerUserId)) throw new Error("Project not found");
    const now = new Date().toISOString();
    const conversation = {
      id: randomUUID(),
      title,
      projectId,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conversation.id, { ...conversation, ownerUserId });
    this.messages.set(conversation.id, []);
    return conversation;
  }

  async getConversation(id: string, ownerUserId: string): Promise<ConversationSummary | undefined> {
    const conversation = this.conversations.get(id);
    if (!conversation || conversation.ownerUserId !== ownerUserId) return undefined;
    return {
      id: conversation.id,
      title: conversation.title,
      projectId: conversation.projectId,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
    };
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

function cloneDecision(decision: ProjectDecision): ProjectDecision {
  return {
    ...decision,
    options: decision.options.map((option) => ({ ...option })),
    evidence: decision.evidence.map((source) => ({ ...source })),
    outcomes: decision.outcomes.map((outcome) => ({ ...outcome })),
    events: decision.events.map((event) => ({ ...event })),
  };
}
