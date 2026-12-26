import { and, asc, desc, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import type {
  ChatMessage,
  ConversationSummary,
  CouncilRun,
  GraphRecordStatus,
  KnowledgeEntity,
  KnowledgeRelationship,
  DecisionEvent,
  DecisionEvidence,
  DecisionOutcome,
  DecisionStatus,
  ProjectDecision,
  ProjectContinuity,
  ProjectContinuitySnapshot,
  ProjectMemoryEvent,
  ProjectMemoryStatus,
  ProjectMemorySource,
  ProjectMemory,
  ProjectSummary,
  ProviderUsage,
} from "@bkp-ai/shared";
import * as schema from "../db/schema.js";
import { authTokens, councilContributions, councilRuns, conversations, decisionEvents, decisionEvidence, decisionOptions, decisionOutcomes, decisions, knowledgeEntities, knowledgeRelationships, messages, projectContinuity, projectContinuitySnapshots, projectMemories, projectMemoryEvents, projectMemorySources, projects, sessions, users, workspaces } from "../db/schema.js";
import type { AuthTokenPurpose, AuthUser, ConversationStore, DecisionUpdate, NewCouncilRun, NewDecision, NewKnowledgeEntity, NewKnowledgeRelationship, ProjectMemoryFilters } from "./conversation-store.js";
import { canTransitionMemory } from "./memory-lifecycle.js";
import { canTransitionDecision } from "./decision-lifecycle.js";

type Database = PostgresJsDatabase<typeof schema>;

function toConversationSummary(row: typeof conversations.$inferSelect): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    projectId: row.projectId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toProjectSummary(row: typeof projects.$inferSelect): ProjectSummary {
  return { id: row.id, name: row.name, description: row.description, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function toProjectMemory(row: typeof projectMemories.$inferSelect): ProjectMemory {
  return { id: row.id, projectId: row.projectId, content: row.content, source: row.source, sourceConversationId: row.sourceConversationId, status: row.status as ProjectMemoryStatus, sensitivity: row.sensitivity as ProjectMemory["sensitivity"], sources: [], events: [], createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function toProjectMemorySource(row: typeof projectMemorySources.$inferSelect): ProjectMemorySource {
  return { type: row.sourceType as ProjectMemorySource["type"], label: row.label, conversationId: row.conversationId, createdAt: row.createdAt.toISOString() };
}

function toProjectMemoryEvent(row: typeof projectMemoryEvents.$inferSelect): ProjectMemoryEvent {
  return { id: row.id, type: row.eventType as ProjectMemoryEvent["type"], status: row.status as ProjectMemoryStatus, createdAt: row.createdAt.toISOString() };
}

function toProjectDecision(row: typeof decisions.$inferSelect): ProjectDecision {
  return {
    id: row.id,
    projectId: row.projectId,
    statement: row.statement,
    context: row.context,
    options: [],
    selectedOption: row.selectedOption,
    reasoning: row.reasoning,
    assumptions: row.assumptions,
    risks: row.risks,
    expectedConsequences: row.expectedConsequences,
    expectedReviewAt: row.expectedReviewAt?.toISOString() ?? null,
    status: row.status as DecisionStatus,
    supersedesDecisionId: row.supersedesDecisionId,
    sensitivity: row.sensitivity as ProjectDecision["sensitivity"],
    evidence: [],
    outcomes: [],
    events: [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDecisionEvidence(row: typeof decisionEvidence.$inferSelect): DecisionEvidence {
  return { type: row.evidenceType as DecisionEvidence["type"], sourceId: row.conversationId ?? row.projectMemoryId, createdAt: row.createdAt.toISOString() };
}

function toDecisionOutcome(row: typeof decisionOutcomes.$inferSelect): DecisionOutcome {
  return { id: row.id, result: row.result, reviewNotes: row.reviewNotes, createdAt: row.createdAt.toISOString() };
}

function toCouncilRun(row: typeof councilRuns.$inferSelect, contributions: CouncilRun["contributions"]): CouncilRun {
  return {
    id: row.id,
    question: row.question,
    status: row.status as CouncilRun["status"],
    contributions,
    synthesisProviderId: row.synthesisProviderId,
    synthesisModelId: row.synthesisModelId,
    synthesis: row.synthesis,
    synthesisError: row.synthesisError,
    ...(row.synthesisUsage ? { synthesisUsage: row.synthesisUsage as ProviderUsage } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

function toKnowledgeEntity(row: typeof knowledgeEntities.$inferSelect): KnowledgeEntity {
  return { id: row.id, projectId: row.projectId, name: row.name, entityType: row.entityType, description: row.description, source: row.source, status: row.status as GraphRecordStatus, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function toKnowledgeRelationship(row: typeof knowledgeRelationships.$inferSelect): KnowledgeRelationship {
  return { id: row.id, projectId: row.projectId, fromEntityId: row.fromEntityId, toEntityId: row.toEntityId, relationshipType: row.relationshipType, description: row.description, source: row.source, status: row.status as GraphRecordStatus, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function toDecisionEvent(row: typeof decisionEvents.$inferSelect): DecisionEvent {
  return { id: row.id, type: row.eventType as DecisionEvent["type"], status: row.status as DecisionStatus, createdAt: row.createdAt.toISOString() };
}

function toProjectContinuity(row: typeof projectContinuity.$inferSelect): ProjectContinuity {
  return { projectId: row.projectId, content: row.content, version: row.version, updatedAt: row.updatedAt.toISOString() };
}

function toProjectContinuitySnapshot(row: typeof projectContinuitySnapshots.$inferSelect): ProjectContinuitySnapshot {
  return { id: row.id, projectId: row.projectId, content: row.content, version: row.version, sourceConversationId: row.sourceConversationId, createdAt: row.createdAt.toISOString() };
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
    contextItemIds: row.contextItemIds ?? [],
    usage: row.usage ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresConversationStore implements ConversationStore {
  constructor(private readonly db: Database) {}

  private async hydrateProjectMemories(rows: Array<typeof projectMemories.$inferSelect>): Promise<ProjectMemory[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [sourceRows, eventRows] = await Promise.all([
      this.db.select().from(projectMemorySources).where(inArray(projectMemorySources.projectMemoryId, ids)).orderBy(asc(projectMemorySources.createdAt)),
      this.db.select().from(projectMemoryEvents).where(inArray(projectMemoryEvents.projectMemoryId, ids)).orderBy(asc(projectMemoryEvents.createdAt), asc(projectMemoryEvents.id)),
    ]);
    const sourcesByMemory = new Map<string, ProjectMemorySource[]>();
    const eventsByMemory = new Map<string, ProjectMemoryEvent[]>();
    for (const row of sourceRows) {
      const entries = sourcesByMemory.get(row.projectMemoryId) ?? [];
      entries.push(toProjectMemorySource(row));
      sourcesByMemory.set(row.projectMemoryId, entries);
    }
    for (const row of eventRows) {
      const entries = eventsByMemory.get(row.projectMemoryId) ?? [];
      entries.push(toProjectMemoryEvent(row));
      eventsByMemory.set(row.projectMemoryId, entries);
    }
    return rows.map((row) => ({
      ...toProjectMemory(row),
      sources: sourcesByMemory.get(row.id) ?? [],
      events: eventsByMemory.get(row.id) ?? [],
    }));
  }

  private async hydrateProjectDecisions(rows: Array<typeof decisions.$inferSelect>): Promise<ProjectDecision[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [optionRows, evidenceRows, outcomeRows, eventRows] = await Promise.all([
      this.db.select().from(decisionOptions).where(inArray(decisionOptions.decisionId, ids)).orderBy(asc(decisionOptions.sortOrder)),
      this.db.select().from(decisionEvidence).where(inArray(decisionEvidence.decisionId, ids)).orderBy(asc(decisionEvidence.createdAt)),
      this.db.select().from(decisionOutcomes).where(inArray(decisionOutcomes.decisionId, ids)).orderBy(asc(decisionOutcomes.createdAt)),
      this.db.select().from(decisionEvents).where(inArray(decisionEvents.decisionId, ids)).orderBy(asc(decisionEvents.createdAt), asc(decisionEvents.id)),
    ]);
    const optionsByDecision = new Map<string, ProjectDecision["options"]>();
    const evidenceByDecision = new Map<string, DecisionEvidence[]>();
    const outcomesByDecision = new Map<string, DecisionOutcome[]>();
    const eventsByDecision = new Map<string, DecisionEvent[]>();
    for (const row of optionRows) {
      const entries = optionsByDecision.get(row.decisionId) ?? [];
      entries.push({ id: row.id, text: row.text, selected: row.isSelected });
      optionsByDecision.set(row.decisionId, entries);
    }
    for (const row of evidenceRows) {
      const entries = evidenceByDecision.get(row.decisionId) ?? [];
      entries.push(toDecisionEvidence(row));
      evidenceByDecision.set(row.decisionId, entries);
    }
    for (const row of outcomeRows) {
      const entries = outcomesByDecision.get(row.decisionId) ?? [];
      entries.push(toDecisionOutcome(row));
      outcomesByDecision.set(row.decisionId, entries);
    }
    for (const row of eventRows) {
      const entries = eventsByDecision.get(row.decisionId) ?? [];
      entries.push(toDecisionEvent(row));
      eventsByDecision.set(row.decisionId, entries);
    }
    return rows.map((row) => ({
      ...toProjectDecision(row),
      options: optionsByDecision.get(row.id) ?? [],
      evidence: evidenceByDecision.get(row.id) ?? [],
      outcomes: outcomesByDecision.get(row.id) ?? [],
      events: eventsByDecision.get(row.id) ?? [],
    }));
  }

  async createUser(email: string, passwordHash: string, emailVerified: boolean = false): Promise<AuthUser> {
    const userId = randomUUID();
    const row = await this.db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({ id: userId, email, passwordHash, emailVerified }).returning();
      await tx.insert(workspaces).values({ id: randomUUID(), ownerUserId: userId, name: "Personal" });
      return created;
    });
    return { id: row.id, email: row.email, passwordHash: row.passwordHash, emailVerified: row.emailVerified };
  }

  async findUserByEmail(email: string): Promise<AuthUser | undefined> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ? { id: row.id, email: row.email, passwordHash: row.passwordHash, emailVerified: row.emailVerified } : undefined;
  }

  async createAuthToken(userId: string, tokenHash: string, purpose: AuthTokenPurpose, expiresAt: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(authTokens).where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose)));
      await tx.insert(authTokens).values({ tokenHash, userId, purpose, expiresAt });
    });
  }

  async verifyEmailToken(tokenHash: string, now: Date): Promise<"verified" | "already_verified" | "invalid" | "expired"> {
    return this.db.transaction(async (tx) => {
      const [token] = await tx.select().from(authTokens).where(and(eq(authTokens.tokenHash, tokenHash), eq(authTokens.purpose, "email_verification"))).for("update").limit(1);
      if (!token) return "invalid";
      await tx.delete(authTokens).where(eq(authTokens.tokenHash, tokenHash));
      const [user] = await tx.select({ id: users.id, emailVerified: users.emailVerified }).from(users).where(eq(users.id, token.userId)).limit(1);
      if (!user) return "invalid";
      if (user.emailVerified) return "already_verified";
      if (token.expiresAt <= now) return "expired";
      await tx.update(users).set({ emailVerified: true }).where(eq(users.id, user.id));
      return "verified";
    });
  }

  async resetPasswordWithToken(tokenHash: string, passwordHash: string, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [token] = await tx.select().from(authTokens).where(and(eq(authTokens.tokenHash, tokenHash), eq(authTokens.purpose, "password_reset"))).for("update").limit(1);
      if (!token) return false;
      await tx.delete(authTokens).where(eq(authTokens.tokenHash, tokenHash));
      if (token.expiresAt <= now) return false;
      await tx.update(users).set({ passwordHash }).where(eq(users.id, token.userId));
      await tx.delete(sessions).where(eq(sessions.userId, token.userId));
      await tx.delete(authTokens).where(eq(authTokens.userId, token.userId));
      return true;
    });
  }

  async createSession(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await this.db.insert(sessions).values({ tokenHash, userId, expiresAt });
  }

  async getSessionUser(tokenHash: string): Promise<AuthUser | undefined> {
    const [row] = await this.db.select({ id: users.id, email: users.email, passwordHash: users.passwordHash, emailVerified: users.emailVerified })
      .from(sessions).innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return row;
  }

  async getSessionUserFromCandidates(tokenHashes: string[]): Promise<AuthUser | undefined> {
    if (!tokenHashes.length) return undefined;
    const [row] = await this.db.select({ id: users.id, email: users.email, passwordHash: users.passwordHash, emailVerified: users.emailVerified })
      .from(sessions).innerJoin(users, eq(sessions.userId, users.id))
      .where(and(inArray(sessions.tokenHash, tokenHashes), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.expiresAt))
      .limit(1);
    return row;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async createProject(ownerUserId: string, name: string, description = ""): Promise<ProjectSummary> {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.ownerUserId, ownerUserId)).limit(1);
    if (!workspace) throw new Error("Personal workspace not found");
    const [row] = await this.db.transaction(async (tx) => {
      const [project] = await tx.insert(projects).values({ id: randomUUID(), ownerUserId, workspaceId: workspace.id, name, description }).returning();
      await tx.insert(projectContinuity).values({ projectId: project.id });
      return [project];
    });
    return toProjectSummary(row);
  }

  async listProjects(ownerUserId: string): Promise<ProjectSummary[]> {
    const rows = await this.db.select().from(projects).where(eq(projects.ownerUserId, ownerUserId)).orderBy(asc(projects.createdAt));
    return rows.map(toProjectSummary);
  }

  async getProject(id: string, ownerUserId: string): Promise<ProjectSummary | undefined> {
    const [row] = await this.db.select().from(projects).where(and(eq(projects.id, id), eq(projects.ownerUserId, ownerUserId))).limit(1);
    return row ? toProjectSummary(row) : undefined;
  }

  async listProjectMemories(projectId: string, ownerUserId: string, filters: ProjectMemoryFilters = {}): Promise<ProjectMemory[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const conditions = [eq(projectMemories.projectId, projectId)];
    if (filters.status) conditions.push(eq(projectMemories.status, filters.status));
    if (filters.query?.trim()) {
      const escaped = filters.query.trim().replace(/[\\%_]/g, "\\$&");
      const pattern = `%${escaped}%`;
      conditions.push(or(ilike(projectMemories.content, pattern), ilike(projectMemories.source, pattern))!);
    }
    const rows = await this.db.select().from(projectMemories).where(and(...conditions)).orderBy(desc(projectMemories.updatedAt), desc(projectMemories.createdAt));
    return this.hydrateProjectMemories(rows);
  }

  async createProjectMemory(projectId: string, ownerUserId: string, content: string, source = "user supplied", sourceConversationId?: string, initialStatus: "proposed" | "confirmed" = "confirmed", sensitivity: "general" | "sensitive" = "general"): Promise<ProjectMemory | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    if (sourceConversationId) {
      const conversation = await this.getConversation(sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    const id = randomUUID();
    const createdAt = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [memory] = await tx.insert(projectMemories).values({ id, projectId, content, source, sourceConversationId, status: initialStatus, sensitivity }).returning();
      await tx.insert(projectMemorySources).values([
        { projectMemoryId: id, sourceType: "user_entry", label: source, createdAt },
        ...(sourceConversationId ? [{ projectMemoryId: id, sourceType: "conversation", label: "Source conversation", conversationId: sourceConversationId, createdAt }] : []),
      ]);
      await tx.insert(projectMemoryEvents).values({ id: randomUUID(), projectMemoryId: id, eventType: "created", status: initialStatus, createdAt });
      await tx.update(projects).set({ updatedAt: createdAt }).where(eq(projects.id, projectId));
      return memory;
    });
    return row ? (await this.hydrateProjectMemories([row]))[0] : undefined;
  }

  async updateProjectMemory(projectId: string, memoryId: string, ownerUserId: string, content: string): Promise<ProjectMemory | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(projectMemories).where(and(eq(projectMemories.projectId, projectId), eq(projectMemories.id, memoryId))).limit(1);
      if (!existing) return undefined;
      const [updated] = await tx.update(projectMemories).set({ content, updatedAt: now }).where(eq(projectMemories.id, memoryId)).returning();
      await tx.insert(projectMemoryEvents).values({ id: randomUUID(), projectMemoryId: memoryId, eventType: "edited", status: updated.status, createdAt: now });
      return updated;
    });
    return row ? (await this.hydrateProjectMemories([row]))[0] : undefined;
  }

  async setProjectMemoryStatus(projectId: string, memoryId: string, ownerUserId: string, status: ProjectMemoryStatus): Promise<ProjectMemory | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(projectMemories).where(and(eq(projectMemories.projectId, projectId), eq(projectMemories.id, memoryId))).limit(1);
      if (!existing) return undefined;
      if (!canTransitionMemory(existing.status as ProjectMemoryStatus, status)) return undefined;
      if (existing.status === status) return existing;
      const [updated] = await tx.update(projectMemories).set({ status, updatedAt: now }).where(eq(projectMemories.id, memoryId)).returning();
      await tx.insert(projectMemoryEvents).values({ id: randomUUID(), projectMemoryId: memoryId, eventType: status, status, createdAt: now });
      return updated;
    });
    return row ? (await this.hydrateProjectMemories([row]))[0] : undefined;
  }

  async deleteProjectMemory(projectId: string, memoryId: string, ownerUserId: string): Promise<boolean> {
    if (!await this.getProject(projectId, ownerUserId)) return false;
    const rows = await this.db.delete(projectMemories).where(and(eq(projectMemories.projectId, projectId), eq(projectMemories.id, memoryId))).returning({ id: projectMemories.id });
    return rows.length > 0;
  }

  async listDecisions(projectId: string, ownerUserId: string): Promise<ProjectDecision[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const rows = await this.db.select().from(decisions)
      .where(and(eq(decisions.projectId, projectId), eq(decisions.ownerUserId, ownerUserId)))
      .orderBy(desc(decisions.updatedAt), desc(decisions.createdAt));
    return this.hydrateProjectDecisions(rows);
  }

  async createDecision(projectId: string, ownerUserId: string, input: NewDecision): Promise<ProjectDecision | undefined> {
    const [project] = await this.db.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.ownerUserId, ownerUserId))).limit(1);
    if (!project) return undefined;
    if (input.selectedOption !== null && !input.options.includes(input.selectedOption)) return undefined;
    if (input.sourceConversationId) {
      const conversation = await this.getConversation(input.sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    if (input.evidenceMemoryIds.length > 0) {
      const evidenceMemories = await this.db.select({ id: projectMemories.id }).from(projectMemories)
        .where(and(eq(projectMemories.projectId, projectId), inArray(projectMemories.id, input.evidenceMemoryIds)));
      if (new Set(evidenceMemories.map((row) => row.id)).size !== new Set(input.evidenceMemoryIds).size) return undefined;
    }
    const id = randomUUID();
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      if (input.supersedesDecisionId) {
        const [previous] = await tx.select().from(decisions).where(and(eq(decisions.id, input.supersedesDecisionId), eq(decisions.projectId, projectId), eq(decisions.ownerUserId, ownerUserId))).limit(1);
        if (!previous || previous.status !== "approved") return undefined;
        await tx.update(decisions).set({ status: "superseded", updatedAt: now }).where(eq(decisions.id, previous.id));
        await tx.insert(decisionEvents).values({ id: randomUUID(), decisionId: previous.id, eventType: "status_changed", status: "superseded", createdAt: now });
      }
      const [created] = await tx.insert(decisions).values({
        id,
        ownerUserId,
        workspaceId: project.workspaceId,
        projectId,
        statement: input.statement,
        context: input.context,
        selectedOption: input.selectedOption,
        reasoning: input.reasoning,
        assumptions: input.assumptions,
        risks: input.risks,
        expectedConsequences: input.expectedConsequences,
        expectedReviewAt: input.expectedReviewAt ? new Date(input.expectedReviewAt) : null,
        sourceConversationId: input.sourceConversationId,
        status: "proposed",
        supersedesDecisionId: input.supersedesDecisionId ?? null,
        sensitivity: input.sensitivity ?? "general",
        createdAt: now,
        updatedAt: now,
      }).returning();
      if (input.options.length > 0) {
        await tx.insert(decisionOptions).values(input.options.map((text, sortOrder) => ({ id: randomUUID(), decisionId: id, text, isSelected: input.selectedOption === text, sortOrder })));
      }
      const evidence = [
        ...(input.sourceConversationId ? [{ id: randomUUID(), decisionId: id, evidenceType: "conversation", conversationId: input.sourceConversationId }] : []),
        ...input.evidenceMemoryIds.map((memoryId) => ({ id: randomUUID(), decisionId: id, evidenceType: "memory", projectMemoryId: memoryId })),
      ];
      if (evidence.length > 0) await tx.insert(decisionEvidence).values(evidence);
      await tx.insert(decisionEvents).values({ id: randomUUID(), decisionId: id, eventType: "created", status: "proposed", createdAt: now });
      return created;
    });
    if (!row) return undefined;
    return (await this.hydrateProjectDecisions([row]))[0];
  }

  async updateDecision(projectId: string, decisionId: string, ownerUserId: string, input: DecisionUpdate): Promise<ProjectDecision | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(decisions).where(and(eq(decisions.projectId, projectId), eq(decisions.ownerUserId, ownerUserId), eq(decisions.id, decisionId))).limit(1);
      if (!existing) return undefined;
      if (input.selectedOption !== undefined && input.selectedOption !== null) {
        const options = await tx.select({ text: decisionOptions.text }).from(decisionOptions).where(eq(decisionOptions.decisionId, decisionId));
        if (!options.some((option) => option.text === input.selectedOption)) return undefined;
      }
      const values: Partial<typeof decisions.$inferInsert> = { updatedAt: now };
      if (input.statement !== undefined) values.statement = input.statement;
      if (input.context !== undefined) values.context = input.context;
      if (input.selectedOption !== undefined) values.selectedOption = input.selectedOption;
      if (input.reasoning !== undefined) values.reasoning = input.reasoning;
      if (input.assumptions !== undefined) values.assumptions = input.assumptions;
      if (input.risks !== undefined) values.risks = input.risks;
      if (input.expectedConsequences !== undefined) values.expectedConsequences = input.expectedConsequences;
      if (input.expectedReviewAt !== undefined) values.expectedReviewAt = input.expectedReviewAt ? new Date(input.expectedReviewAt) : null;
      const [updated] = await tx.update(decisions).set(values).where(eq(decisions.id, decisionId)).returning();
      if (input.selectedOption !== undefined) {
        await tx.update(decisionOptions).set({ isSelected: false }).where(eq(decisionOptions.decisionId, decisionId));
        if (input.selectedOption !== null) await tx.update(decisionOptions).set({ isSelected: true }).where(and(eq(decisionOptions.decisionId, decisionId), eq(decisionOptions.text, input.selectedOption)));
      }
      await tx.insert(decisionEvents).values({ id: randomUUID(), decisionId, eventType: "edited", status: existing.status, createdAt: now });
      return updated;
    });
    return row ? (await this.hydrateProjectDecisions([row]))[0] : undefined;
  }

  async setDecisionStatus(projectId: string, decisionId: string, ownerUserId: string, status: DecisionStatus): Promise<ProjectDecision | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date();
    const row = await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(decisions).where(and(eq(decisions.projectId, projectId), eq(decisions.ownerUserId, ownerUserId), eq(decisions.id, decisionId))).limit(1);
      if (!existing) return undefined;
      if (!canTransitionDecision(existing.status as DecisionStatus, status)) return undefined;
      if (existing.status === status) return existing;
      const [updated] = await tx.update(decisions).set({ status, updatedAt: now }).where(eq(decisions.id, decisionId)).returning();
      await tx.insert(decisionEvents).values({ id: randomUUID(), decisionId, eventType: "status_changed", status, createdAt: now });
      return updated;
    });
    return row ? (await this.hydrateProjectDecisions([row]))[0] : undefined;
  }

  async addDecisionOutcome(projectId: string, decisionId: string, ownerUserId: string, result: string, reviewNotes: string): Promise<DecisionOutcome | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const now = new Date();
    const outcome = await this.db.transaction(async (tx) => {
      const [decision] = await tx.select().from(decisions).where(and(eq(decisions.projectId, projectId), eq(decisions.ownerUserId, ownerUserId), eq(decisions.id, decisionId))).limit(1);
      if (!decision) return undefined;
      const [created] = await tx.insert(decisionOutcomes).values({ id: randomUUID(), decisionId, result, reviewNotes, createdAt: now }).returning();
      await tx.update(decisions).set({ updatedAt: now }).where(eq(decisions.id, decisionId));
      await tx.insert(decisionEvents).values({ id: randomUUID(), decisionId, eventType: "outcome_recorded", status: decision.status, createdAt: now });
      return created;
    });
    return outcome ? toDecisionOutcome(outcome) : undefined;
  }

  async createCouncilRun(ownerUserId: string, input: NewCouncilRun): Promise<CouncilRun> {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.ownerUserId, ownerUserId)).limit(1);
    if (!workspace) throw new Error("Personal workspace not found");
    const now = new Date();
    const runId = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.insert(councilRuns).values({
        id: runId,
        ownerUserId,
        workspaceId: workspace.id,
        question: input.question,
        status: input.status,
        synthesisProviderId: input.synthesisProviderId,
        synthesisModelId: input.synthesisModelId,
        synthesis: input.synthesis,
        synthesisError: input.synthesisError,
        synthesisUsage: input.synthesisUsage,
        createdAt: now,
      });
      if (input.contributions.length) {
        await tx.insert(councilContributions).values(input.contributions.map((contribution, index) => ({
          id: randomUUID(),
          councilRunId: runId,
          providerId: contribution.providerId,
          providerName: contribution.providerName,
          modelId: contribution.modelId,
          modelName: contribution.modelName,
          status: contribution.status,
          response: contribution.response,
          error: contribution.error,
          usage: contribution.usage,
          createdAt: new Date(now.getTime() + index),
        })));
      }
    });
    const created = (await this.listCouncilRuns(ownerUserId)).find((run) => run.id === runId);
    if (!created) throw new Error("Failed to persist Council run");
    return created;
  }

  async listCouncilRuns(ownerUserId: string): Promise<CouncilRun[]> {
    const runs = await this.db.select().from(councilRuns)
      .where(eq(councilRuns.ownerUserId, ownerUserId))
      .orderBy(desc(councilRuns.createdAt), desc(councilRuns.id));
    if (!runs.length) return [];
    const contributions = await this.db.select().from(councilContributions)
      .where(inArray(councilContributions.councilRunId, runs.map((run) => run.id)))
      .orderBy(asc(councilContributions.createdAt), asc(councilContributions.id));
    const byRun = new Map<string, CouncilRun["contributions"]>();
    for (const row of contributions) {
      const current = byRun.get(row.councilRunId) ?? [];
      current.push({ id: row.id, providerId: row.providerId, providerName: row.providerName, modelId: row.modelId, modelName: row.modelName, status: row.status as CouncilRun["contributions"][number]["status"], response: row.response, error: row.error, ...(row.usage ? { usage: row.usage as ProviderUsage } : {}), createdAt: row.createdAt.toISOString() });
      byRun.set(row.councilRunId, current);
    }
    return runs.map((run) => toCouncilRun(run, byRun.get(run.id) ?? []));
  }

  async listKnowledgeGraph(projectId: string, ownerUserId: string): Promise<{ entities: KnowledgeEntity[]; relationships: KnowledgeRelationship[] } | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const [entities, relationships] = await Promise.all([
      this.db.select().from(knowledgeEntities).where(and(eq(knowledgeEntities.projectId, projectId), eq(knowledgeEntities.ownerUserId, ownerUserId))).orderBy(asc(knowledgeEntities.createdAt), asc(knowledgeEntities.id)),
      this.db.select().from(knowledgeRelationships).where(and(eq(knowledgeRelationships.projectId, projectId), eq(knowledgeRelationships.ownerUserId, ownerUserId))).orderBy(asc(knowledgeRelationships.createdAt), asc(knowledgeRelationships.id)),
    ]);
    return { entities: entities.map(toKnowledgeEntity), relationships: relationships.map(toKnowledgeRelationship) };
  }

  async createKnowledgeEntity(projectId: string, ownerUserId: string, input: NewKnowledgeEntity): Promise<KnowledgeEntity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const [row] = await this.db.insert(knowledgeEntities).values({ id: randomUUID(), projectId, ownerUserId, ...input }).returning();
    return row ? toKnowledgeEntity(row) : undefined;
  }

  async setKnowledgeEntityStatus(projectId: string, entityId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeEntity | undefined> {
    const [row] = await this.db.update(knowledgeEntities).set({ status, updatedAt: new Date() }).where(and(eq(knowledgeEntities.projectId, projectId), eq(knowledgeEntities.id, entityId), eq(knowledgeEntities.ownerUserId, ownerUserId))).returning();
    return row ? toKnowledgeEntity(row) : undefined;
  }

  async deleteKnowledgeEntity(projectId: string, entityId: string, ownerUserId: string): Promise<boolean> {
    const rows = await this.db.delete(knowledgeEntities).where(and(eq(knowledgeEntities.projectId, projectId), eq(knowledgeEntities.id, entityId), eq(knowledgeEntities.ownerUserId, ownerUserId))).returning({ id: knowledgeEntities.id });
    return rows.length > 0;
  }

  async createKnowledgeRelationship(projectId: string, ownerUserId: string, input: NewKnowledgeRelationship): Promise<KnowledgeRelationship | undefined> {
    const ownedEntities = await this.db.select({ id: knowledgeEntities.id }).from(knowledgeEntities).where(and(eq(knowledgeEntities.projectId, projectId), eq(knowledgeEntities.ownerUserId, ownerUserId), inArray(knowledgeEntities.id, [input.fromEntityId, input.toEntityId])));
    if (ownedEntities.length !== 2) return undefined;
    const [row] = await this.db.insert(knowledgeRelationships).values({ id: randomUUID(), projectId, ownerUserId, ...input }).returning();
    return row ? toKnowledgeRelationship(row) : undefined;
  }

  async setKnowledgeRelationshipStatus(projectId: string, relationshipId: string, ownerUserId: string, status: GraphRecordStatus): Promise<KnowledgeRelationship | undefined> {
    const [row] = await this.db.update(knowledgeRelationships).set({ status, updatedAt: new Date() }).where(and(eq(knowledgeRelationships.projectId, projectId), eq(knowledgeRelationships.id, relationshipId), eq(knowledgeRelationships.ownerUserId, ownerUserId))).returning();
    return row ? toKnowledgeRelationship(row) : undefined;
  }

  async deleteKnowledgeRelationship(projectId: string, relationshipId: string, ownerUserId: string): Promise<boolean> {
    const rows = await this.db.delete(knowledgeRelationships).where(and(eq(knowledgeRelationships.projectId, projectId), eq(knowledgeRelationships.id, relationshipId), eq(knowledgeRelationships.ownerUserId, ownerUserId))).returning({ id: knowledgeRelationships.id });
    return rows.length > 0;
  }

  async getProjectContinuity(projectId: string, ownerUserId: string): Promise<ProjectContinuity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const [row] = await this.db.select().from(projectContinuity).where(eq(projectContinuity.projectId, projectId)).limit(1);
    return row ? toProjectContinuity(row) : undefined;
  }

  async listProjectContinuitySnapshots(projectId: string, ownerUserId: string): Promise<ProjectContinuitySnapshot[] | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    const rows = await this.db.select().from(projectContinuitySnapshots)
      .where(eq(projectContinuitySnapshots.projectId, projectId))
      .orderBy(desc(projectContinuitySnapshots.version));
    return rows.map(toProjectContinuitySnapshot);
  }

  async saveProjectContinuity(projectId: string, ownerUserId: string, content: string, sourceConversationId?: string): Promise<ProjectContinuity | undefined> {
    if (!await this.getProject(projectId, ownerUserId)) return undefined;
    if (sourceConversationId) {
      const conversation = await this.getConversation(sourceConversationId, ownerUserId);
      if (!conversation || conversation.projectId !== projectId) return undefined;
    }
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(projectContinuity).values({ projectId, content })
        .onConflictDoUpdate({ target: projectContinuity.projectId, set: { content, version: sql`${projectContinuity.version} + 1`, updatedAt: new Date() } }).returning();
      if (!row) return undefined;
      await tx.insert(projectContinuitySnapshots).values({ projectId, version: row.version, content, sourceConversationId });
      return toProjectContinuity(row);
    });
  }

  async createConversation(ownerUserId: string, title = "New Chat", projectId: string | null = null): Promise<ConversationSummary> {
    const [workspace] = await this.db.select().from(workspaces).where(eq(workspaces.ownerUserId, ownerUserId)).limit(1);
    if (!workspace) throw new Error("Personal workspace not found");
    if (projectId && !await this.getProject(projectId, ownerUserId)) throw new Error("Project not found");
    const [row] = await this.db
      .insert(conversations)
      .values({ id: randomUUID(), ownerUserId, workspaceId: workspace.id, title, projectId })
      .returning();
    return toConversationSummary(row);
  }

  async getConversation(id: string, ownerUserId: string): Promise<ConversationSummary | undefined> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.ownerUserId, ownerUserId)))
      .limit(1);
    return row ? toConversationSummary(row) : undefined;
  }

  async listMessages(conversationId: string): Promise<ChatMessage[]> {
    const rows = await this.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt), asc(messages.id));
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
      contextItemIds: message.contextItemIds,
      usage: message.usage,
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
