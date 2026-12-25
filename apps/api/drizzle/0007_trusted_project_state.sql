ALTER TABLE project_memories DROP CONSTRAINT IF EXISTS project_memories_status_check;
ALTER TABLE project_memories
  ADD CONSTRAINT project_memories_status_check
  CHECK (status IN ('proposed', 'confirmed', 'disputed', 'superseded', 'expired', 'archived', 'rejected'));

ALTER TABLE project_memory_events DROP CONSTRAINT IF EXISTS project_memory_events_type_check;
ALTER TABLE project_memory_events
  ADD CONSTRAINT project_memory_events_type_check
  CHECK (event_type IN ('created', 'edited', 'proposed', 'confirmed', 'rejected', 'disputed', 'superseded', 'expired', 'archived'));
ALTER TABLE project_memory_events DROP CONSTRAINT IF EXISTS project_memory_events_status_check;
ALTER TABLE project_memory_events
  ADD CONSTRAINT project_memory_events_status_check
  CHECK (status IN ('proposed', 'confirmed', 'disputed', 'superseded', 'expired', 'archived', 'rejected'));

ALTER TABLE decisions
  ADD COLUMN supersedes_decision_id uuid REFERENCES decisions(id) ON DELETE SET NULL;
CREATE INDEX decisions_supersedes_idx ON decisions(supersedes_decision_id);

ALTER TABLE project_memories
  ADD COLUMN sensitivity varchar(20) NOT NULL DEFAULT 'general';
ALTER TABLE project_memories
  ADD CONSTRAINT project_memories_sensitivity_check CHECK (sensitivity IN ('general', 'sensitive'));
ALTER TABLE decisions
  ADD COLUMN sensitivity varchar(20) NOT NULL DEFAULT 'general';
ALTER TABLE decisions
  ADD CONSTRAINT decisions_sensitivity_check CHECK (sensitivity IN ('general', 'sensitive'));

ALTER TABLE messages
  ADD COLUMN context_item_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE messages
  ADD COLUMN usage jsonb;
