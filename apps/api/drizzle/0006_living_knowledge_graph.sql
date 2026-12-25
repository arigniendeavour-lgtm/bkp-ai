CREATE TABLE "knowledge_entities" (
  "id" uuid PRIMARY KEY NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "name" varchar(200) NOT NULL,
  "entity_type" varchar(100) NOT NULL,
  "description" varchar(4000) NOT NULL,
  "source" varchar(300) NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'confirmed',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "knowledge_entities_status_check" CHECK ("status" IN ('confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX "knowledge_entities_project_status_idx" ON "knowledge_entities" USING btree ("project_id", "status");
--> statement-breakpoint
CREATE TABLE "knowledge_relationships" (
  "id" uuid PRIMARY KEY NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE cascade,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "from_entity_id" uuid NOT NULL REFERENCES "knowledge_entities"("id") ON DELETE cascade,
  "to_entity_id" uuid NOT NULL REFERENCES "knowledge_entities"("id") ON DELETE cascade,
  "relationship_type" varchar(120) NOT NULL,
  "description" varchar(4000) NOT NULL,
  "source" varchar(300) NOT NULL,
  "status" varchar(20) NOT NULL DEFAULT 'confirmed',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "knowledge_relationships_status_check" CHECK ("status" IN ('confirmed', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX "knowledge_relationships_project_status_idx" ON "knowledge_relationships" USING btree ("project_id", "status");
--> statement-breakpoint
CREATE INDEX "knowledge_relationships_from_idx" ON "knowledge_relationships" USING btree ("from_entity_id");
--> statement-breakpoint
CREATE INDEX "knowledge_relationships_to_idx" ON "knowledge_relationships" USING btree ("to_entity_id");
