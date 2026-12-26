import {
  AnyPgColumn,
  check,
  boolean,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  uniqueIndex,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { MessageContent } from "@bkp-ai/shared";

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  emailVerified: boolean("email_verified").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("users_email_idx").on(table.email)]);

export const authTokens = pgTable("auth_tokens", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: varchar("purpose", { length: 30 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("auth_tokens_user_purpose_idx").on(table.userId, table.purpose),
  index("auth_tokens_expires_at_idx").on(table.expiresAt),
  check("auth_tokens_purpose_check", sql`${table.purpose} in ('email_verification', 'password_reset')`),
]);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("sessions_expires_at_idx").on(table.expiresAt)]);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey(),
    ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: varchar("title", { length: 200 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("conversations_owner_updated_at_idx").on(table.ownerUserId, table.updatedAt),
    index("conversations_updated_at_idx").on(table.updatedAt),
    index("conversations_project_updated_at_idx").on(table.projectId, table.updatedAt),
  ],
);

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  description: varchar("description", { length: 2000 }).notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("projects_owner_updated_at_idx").on(table.ownerUserId, table.updatedAt)]);

export const projectMemories = pgTable("project_memories", {
  id: uuid("id").primaryKey(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  content: varchar("content", { length: 4000 }).notNull(),
  source: varchar("source", { length: 200 }).notNull().default("user"),
  sourceConversationId: uuid("source_conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  status: varchar("status", { length: 20 }).notNull().default("confirmed"),
  sensitivity: varchar("sensitivity", { length: 20 }).notNull().default("general"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("project_memories_project_updated_idx").on(table.projectId, table.updatedAt),
  index("project_memories_project_status_updated_idx").on(table.projectId, table.status, table.updatedAt),
  check("project_memories_status_check", sql`${table.status} in ('proposed', 'confirmed', 'disputed', 'superseded', 'expired', 'archived', 'rejected')`),
  check("project_memories_sensitivity_check", sql`${table.sensitivity} in ('general', 'sensitive')`),
]);

export const projectMemorySources = pgTable("project_memory_sources", {
  projectMemoryId: uuid("project_memory_id").notNull().references(() => projectMemories.id, { onDelete: "cascade" }),
  sourceType: varchar("source_type", { length: 40 }).notNull(),
  label: varchar("label", { length: 200 }).notNull(),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.projectMemoryId, table.sourceType] }),
  check("project_memory_sources_type_check", sql`${table.sourceType} in ('user_entry', 'conversation')`),
]);

export const projectMemoryEvents = pgTable("project_memory_events", {
  id: uuid("id").primaryKey(),
  projectMemoryId: uuid("project_memory_id").notNull().references(() => projectMemories.id, { onDelete: "cascade" }),
  eventType: varchar("event_type", { length: 20 }).notNull(),
  status: varchar("status", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("project_memory_events_memory_created_idx").on(table.projectMemoryId, table.createdAt),
  check("project_memory_events_type_check", sql`${table.eventType} in ('created', 'edited', 'proposed', 'confirmed', 'rejected', 'disputed', 'superseded', 'expired', 'archived')`),
  check("project_memory_events_status_check", sql`${table.status} in ('proposed', 'confirmed', 'disputed', 'superseded', 'expired', 'archived', 'rejected')`),
]);

export const projectContinuity = pgTable("project_continuity", {
  projectId: uuid("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  content: varchar("content", { length: 8000 }).notNull().default(""),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const projectContinuitySnapshots = pgTable("project_continuity_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  content: varchar("content", { length: 8000 }).notNull(),
  sourceConversationId: uuid("source_conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("project_continuity_snapshots_project_version_idx").on(table.projectId, table.version),
  index("project_continuity_snapshots_project_created_idx").on(table.projectId, table.createdAt),
]);

export const decisions = pgTable("decisions", {
  id: uuid("id").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  statement: varchar("statement", { length: 1000 }).notNull(),
  context: varchar("context", { length: 4000 }).notNull().default(""),
  selectedOption: varchar("selected_option", { length: 500 }),
  reasoning: varchar("reasoning", { length: 4000 }).notNull().default(""),
  assumptions: varchar("assumptions", { length: 3000 }).notNull().default(""),
  risks: varchar("risks", { length: 3000 }).notNull().default(""),
  expectedConsequences: varchar("expected_consequences", { length: 3000 }).notNull().default(""),
  expectedReviewAt: timestamp("expected_review_at", { withTimezone: true }),
  status: varchar("status", { length: 20 }).notNull().default("proposed"),
  supersedesDecisionId: uuid("supersedes_decision_id").references((): AnyPgColumn => decisions.id, { onDelete: "set null" }),
  sensitivity: varchar("sensitivity", { length: 20 }).notNull().default("general"),
  sourceConversationId: uuid("source_conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("decisions_owner_project_updated_idx").on(table.ownerUserId, table.projectId, table.updatedAt),
  index("decisions_project_status_updated_idx").on(table.projectId, table.status, table.updatedAt),
  check("decisions_status_check", sql`${table.status} in ('proposed', 'approved', 'superseded', 'reversed', 'completed')`),
  check("decisions_sensitivity_check", sql`${table.sensitivity} in ('general', 'sensitive')`),
]);

export const decisionOptions = pgTable("decision_options", {
  id: uuid("id").primaryKey(),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  text: varchar("text", { length: 500 }).notNull(),
  isSelected: boolean("is_selected").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => [index("decision_options_decision_order_idx").on(table.decisionId, table.sortOrder)]);

export const decisionEvidence = pgTable("decision_evidence", {
  id: uuid("id").primaryKey(),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  evidenceType: varchar("evidence_type", { length: 20 }).notNull(),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  projectMemoryId: uuid("project_memory_id").references(() => projectMemories.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("decision_evidence_decision_idx").on(table.decisionId),
  check("decision_evidence_type_check", sql`${table.evidenceType} in ('conversation', 'memory')`),
  check("decision_evidence_source_check", sql`(${table.evidenceType} = 'conversation' and ${table.projectMemoryId} is null) or (${table.evidenceType} = 'memory' and ${table.conversationId} is null)`),
]);

export const decisionOutcomes = pgTable("decision_outcomes", {
  id: uuid("id").primaryKey(),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  result: varchar("result", { length: 2000 }).notNull(),
  reviewNotes: varchar("review_notes", { length: 2000 }).notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("decision_outcomes_decision_created_idx").on(table.decisionId, table.createdAt)]);

export const decisionEvents = pgTable("decision_events", {
  id: uuid("id").primaryKey(),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "cascade" }),
  eventType: varchar("event_type", { length: 30 }).notNull(),
  status: varchar("status", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("decision_events_decision_created_idx").on(table.decisionId, table.createdAt),
  check("decision_events_type_check", sql`${table.eventType} in ('created', 'edited', 'status_changed', 'outcome_recorded')`),
  check("decision_events_status_check", sql`${table.status} in ('proposed', 'approved', 'superseded', 'reversed', 'completed')`),
]);

export const councilRuns = pgTable("council_runs", {
  id: uuid("id").primaryKey(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  question: varchar("question", { length: 8000 }).notNull(),
  status: varchar("status", { length: 20 }).notNull(),
  synthesisProviderId: varchar("synthesis_provider_id", { length: 100 }),
  synthesisModelId: varchar("synthesis_model_id", { length: 200 }),
  synthesis: varchar("synthesis", { length: 16000 }),
  synthesisError: varchar("synthesis_error", { length: 1000 }),
  synthesisUsage: jsonb("synthesis_usage"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("council_runs_owner_created_idx").on(table.ownerUserId, table.createdAt),
  check("council_runs_status_check", sql`${table.status} in ('completed', 'partial', 'failed')`),
]);

export const councilContributions = pgTable("council_contributions", {
  id: uuid("id").primaryKey(),
  councilRunId: uuid("council_run_id").notNull().references(() => councilRuns.id, { onDelete: "cascade" }),
  providerId: varchar("provider_id", { length: 100 }).notNull(),
  providerName: varchar("provider_name", { length: 160 }).notNull(),
  modelId: varchar("model_id", { length: 200 }).notNull(),
  modelName: varchar("model_name", { length: 160 }).notNull(),
  status: varchar("status", { length: 20 }).notNull(),
  response: varchar("response", { length: 12000 }),
  error: varchar("error", { length: 1000 }),
  usage: jsonb("usage"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("council_contributions_run_created_idx").on(table.councilRunId, table.createdAt),
  check("council_contributions_status_check", sql`${table.status} in ('completed', 'failed')`),
]);

export const knowledgeEntities = pgTable("knowledge_entities", {
  id: uuid("id").primaryKey(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 200 }).notNull(),
  entityType: varchar("entity_type", { length: 100 }).notNull(),
  description: varchar("description", { length: 4000 }).notNull(),
  source: varchar("source", { length: 300 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("confirmed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("knowledge_entities_project_status_idx").on(table.projectId, table.status),
  check("knowledge_entities_status_check", sql`${table.status} in ('confirmed', 'rejected')`),
]);

export const knowledgeRelationships = pgTable("knowledge_relationships", {
  id: uuid("id").primaryKey(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fromEntityId: uuid("from_entity_id").notNull().references(() => knowledgeEntities.id, { onDelete: "cascade" }),
  toEntityId: uuid("to_entity_id").notNull().references(() => knowledgeEntities.id, { onDelete: "cascade" }),
  relationshipType: varchar("relationship_type", { length: 120 }).notNull(),
  description: varchar("description", { length: 4000 }).notNull(),
  source: varchar("source", { length: 300 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("confirmed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("knowledge_relationships_project_status_idx").on(table.projectId, table.status),
  index("knowledge_relationships_from_idx").on(table.fromEntityId),
  index("knowledge_relationships_to_idx").on(table.toEntityId),
  check("knowledge_relationships_status_check", sql`${table.status} in ('confirmed', 'rejected')`),
]);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: varchar("role", { length: 20 }).notNull(),
    content: jsonb("content").$type<MessageContent>().notNull(),
    providerId: varchar("provider_id", { length: 100 }),
    modelId: varchar("model_id", { length: 200 }),
    contextItemIds: jsonb("context_item_ids").$type<string[]>().notNull().default([]),
    usage: jsonb("usage").$type<{ inputTokens?: number; outputTokens?: number; totalTokens?: number } | null>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("messages_conversation_sequence_idx").on(
      table.conversationId,
      table.id,
    ),
    check(
      "messages_role_check",
      sql`${table.role} in ('user', 'assistant')`,
    ),
  ],
);
