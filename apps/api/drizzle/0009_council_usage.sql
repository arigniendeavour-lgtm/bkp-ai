ALTER TABLE council_contributions
  ADD COLUMN usage jsonb;
--> statement-breakpoint
ALTER TABLE council_runs
  ADD COLUMN synthesis_usage jsonb;
