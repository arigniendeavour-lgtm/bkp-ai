ALTER TABLE "project_memories"
  ADD COLUMN "status" varchar(20) NOT NULL DEFAULT 'confirmed';
--> statement-breakpoint
ALTER TABLE "project_memories"
  ADD CONSTRAINT "project_memories_status_check"
  CHECK ("status" IN ('confirmed', 'rejected'));
--> statement-breakpoint
CREATE INDEX "project_memories_project_status_updated_idx"
  ON "project_memories" USING btree ("project_id", "status", "updated_at");
--> statement-breakpoint
CREATE TABLE "project_memory_sources" (
  "project_memory_id" uuid NOT NULL REFERENCES "project_memories"("id") ON DELETE cascade,
  "source_type" varchar(40) NOT NULL,
  "label" varchar(200) NOT NULL,
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "project_memory_sources_pkey" PRIMARY KEY ("project_memory_id", "source_type"),
  CONSTRAINT "project_memory_sources_type_check"
    CHECK ("source_type" IN ('user_entry', 'conversation'))
);
--> statement-breakpoint
INSERT INTO "project_memory_sources" (
  "project_memory_id", "source_type", "label", "created_at"
)
SELECT "id", 'user_entry', "source", "created_at"
FROM "project_memories";
--> statement-breakpoint
INSERT INTO "project_memory_sources" (
  "project_memory_id", "source_type", "label", "conversation_id", "created_at"
)
SELECT "id", 'conversation', 'Source conversation', "source_conversation_id", "created_at"
FROM "project_memories"
WHERE "source_conversation_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "project_memory_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "project_memory_id" uuid NOT NULL REFERENCES "project_memories"("id") ON DELETE cascade,
  "event_type" varchar(20) NOT NULL,
  "status" varchar(20) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "project_memory_events_type_check"
    CHECK ("event_type" IN ('created', 'edited', 'confirmed', 'rejected')),
  CONSTRAINT "project_memory_events_status_check"
    CHECK ("status" IN ('confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX "project_memory_events_memory_created_idx"
  ON "project_memory_events" USING btree ("project_memory_id", "created_at");
--> statement-breakpoint
INSERT INTO "project_memory_events" ("id", "project_memory_id", "event_type", "status", "created_at")
SELECT "id", "id", 'created', "status", "created_at"
FROM "project_memories";
