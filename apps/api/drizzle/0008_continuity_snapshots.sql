CREATE TABLE project_continuity_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version integer NOT NULL,
  content varchar(8000) NOT NULL,
  source_conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_continuity_snapshots_project_version_unique UNIQUE (project_id, version)
);
--> statement-breakpoint
CREATE INDEX project_continuity_snapshots_project_created_idx
  ON project_continuity_snapshots(project_id, created_at DESC);
--> statement-breakpoint
INSERT INTO project_continuity_snapshots (project_id, version, content, created_at)
  SELECT project_id, version, content, updated_at FROM project_continuity;
