-- Phase 1 Checkpoint 3 Workstream C: Persist differential & repeat verification summary on script versions.
-- Rollback: ALTER TABLE test_script_versions DROP COLUMN IF EXISTS verification_summary;

ALTER TABLE test_script_versions
    ADD COLUMN IF NOT EXISTS verification_summary JSONB DEFAULT NULL;
