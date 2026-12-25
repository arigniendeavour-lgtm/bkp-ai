CREATE TABLE "decisions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "statement" varchar(1000) NOT NULL,
  "context" varchar(4000) NOT NULL DEFAULT '',
  "selected_option" varchar(500),
  "reasoning" varchar(4000) NOT NULL DEFAULT '',
  "assumptions" varchar(3000) NOT NULL DEFAULT '',
  "risks" varchar(3000) NOT NULL DEFAULT '',
  "expected_consequences" varchar(3000) NOT NULL DEFAULT '',
  "expected_review_at" timestamp with time zone,
  "status" varchar(20) NOT NULL DEFAULT 'proposed',
  "source_conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "decisions_status_check"
    CHECK ("status" IN ('proposed', 'approved', 'superseded', 'reversed', 'completed'))
);
--> statement-breakpoint
CREATE INDEX "decisions_owner_project_updated_idx"
  ON "decisions" USING btree ("owner_user_id", "project_id", "updated_at");
--> statement-breakpoint
CREATE INDEX "decisions_project_status_updated_idx"
  ON "decisions" USING btree ("project_id", "status", "updated_at");
--> statement-breakpoint
CREATE TABLE "decision_options" (
  "id" uuid PRIMARY KEY NOT NULL,
  "decision_id" uuid NOT NULL REFERENCES "decisions"("id") ON DELETE cascade,
  "text" varchar(500) NOT NULL,
  "is_selected" boolean NOT NULL DEFAULT false,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX "decision_options_decision_order_idx"
  ON "decision_options" USING btree ("decision_id", "sort_order");
--> statement-breakpoint
CREATE TABLE "decision_evidence" (
  "id" uuid PRIMARY KEY NOT NULL,
  "decision_id" uuid NOT NULL REFERENCES "decisions"("id") ON DELETE cascade,
  "evidence_type" varchar(20) NOT NULL,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "project_memory_id" uuid REFERENCES "project_memories"("id") ON DELETE set null,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "decision_evidence_type_check"
    CHECK ("evidence_type" IN ('conversation', 'memory')),
  CONSTRAINT "decision_evidence_source_check"
    CHECK (("evidence_type" = 'conversation' AND "project_memory_id" IS NULL)
      OR ("evidence_type" = 'memory' AND "conversation_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "decision_evidence_decision_idx"
  ON "decision_evidence" USING btree ("decision_id");
--> statement-breakpoint
CREATE TABLE "decision_outcomes" (
  "id" uuid PRIMARY KEY NOT NULL,
  "decision_id" uuid NOT NULL REFERENCES "decisions"("id") ON DELETE cascade,
  "result" varchar(2000) NOT NULL,
  "review_notes" varchar(2000) NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "decision_outcomes_decision_created_idx"
  ON "decision_outcomes" USING btree ("decision_id", "created_at");
--> statement-breakpoint
CREATE TABLE "decision_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "decision_id" uuid NOT NULL REFERENCES "decisions"("id") ON DELETE cascade,
  "event_type" varchar(30) NOT NULL,
  "status" varchar(20) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "decision_events_type_check"
    CHECK ("event_type" IN ('created', 'edited', 'status_changed', 'outcome_recorded')),
  CONSTRAINT "decision_events_status_check"
    CHECK ("status" IN ('proposed', 'approved', 'superseded', 'reversed', 'completed'))
);
--> statement-breakpoint
CREATE INDEX "decision_events_decision_created_idx"
  ON "decision_events" USING btree ("decision_id", "created_at");
