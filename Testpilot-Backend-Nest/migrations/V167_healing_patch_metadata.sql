-- Phase 1 Checkpoint 2 Workstream C: Persist structured healing patch metadata on script versions.
-- Rollback: ALTER TABLE test_script_versions DROP COLUMN IF EXISTS healing_patch;

ALTER TABLE test_script_versions
    ADD COLUMN IF NOT EXISTS healing_patch JSONB DEFAULT NULL;
