CREATE TABLE "users" (
  "id" uuid PRIMARY KEY NOT NULL,
  "email" varchar(320) NOT NULL,
  "password_hash" varchar(255) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_idx" ON "users" USING btree ("email");
--> statement-breakpoint
CREATE TABLE "workspaces" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "name" varchar(120) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
  "token_hash" varchar(64) PRIMARY KEY NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");
--> statement-breakpoint
INSERT INTO "users" ("id", "email", "password_hash")
VALUES ('00000000-0000-4000-8000-000000000001', 'legacy-migration@bkp-ai.invalid', '!disabled-legacy-account!');
--> statement-breakpoint
INSERT INTO "workspaces" ("id", "owner_user_id", "name")
VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'Legacy conversations');
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "owner_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "workspace_id" uuid;
--> statement-breakpoint
UPDATE "conversations"
SET "owner_user_id" = '00000000-0000-4000-8000-000000000001',
    "workspace_id" = '00000000-0000-4000-8000-000000000002';
--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "owner_user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "workspace_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_owner_user_id_users_id_fk"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspace_id_workspaces_id_fk"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "conversations_owner_updated_at_idx" ON "conversations" USING btree ("owner_user_id", "updated_at");
