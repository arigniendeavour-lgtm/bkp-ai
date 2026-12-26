CREATE TABLE "council_runs" (
  "id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE cascade,
  "question" varchar(8000) NOT NULL,
  "status" varchar(20) NOT NULL,
  "synthesis_provider_id" varchar(100),
  "synthesis_model_id" varchar(200),
  "synthesis" varchar(16000),
  "synthesis_error" varchar(1000),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "council_runs_status_check" CHECK ("status" IN ('completed', 'partial', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "council_runs_owner_created_idx" ON "council_runs" USING btree ("owner_user_id", "created_at");
--> statement-breakpoint
CREATE TABLE "council_contributions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "council_run_id" uuid NOT NULL REFERENCES "council_runs"("id") ON DELETE cascade,
  "provider_id" varchar(100) NOT NULL,
  "provider_name" varchar(160) NOT NULL,
  "model_id" varchar(200) NOT NULL,
  "model_name" varchar(160) NOT NULL,
  "status" varchar(20) NOT NULL,
  "response" varchar(12000),
  "error" varchar(1000),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "council_contributions_status_check" CHECK ("status" IN ('completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "council_contributions_run_created_idx" ON "council_contributions" USING btree ("council_run_id", "created_at");
