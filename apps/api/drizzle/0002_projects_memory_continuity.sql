CREATE TABLE "projects" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "name" varchar(160) NOT NULL,
  "description" varchar(2000) NOT NULL DEFAULT '',
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "projects_owner_updated_at_idx" ON "projects" USING btree ("owner_user_id", "updated_at");
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "project_id" uuid;
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "conversations_project_updated_at_idx" ON "conversations" USING btree ("project_id", "updated_at");
--> statement-breakpoint
CREATE TABLE "project_memories" (
  "id" uuid PRIMARY KEY NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "content" varchar(4000) NOT NULL,
  "source" varchar(200) NOT NULL DEFAULT 'user',
  "source_conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "project_memories_project_updated_idx" ON "project_memories" USING btree ("project_id", "updated_at");
--> statement-breakpoint
CREATE TABLE "project_continuity" (
  "project_id" uuid PRIMARY KEY NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "content" varchar(8000) NOT NULL DEFAULT '',
  "version" integer NOT NULL DEFAULT 1,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
