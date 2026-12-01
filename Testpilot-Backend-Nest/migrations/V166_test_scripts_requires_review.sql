-- Phase 0 Workstream A: Add requires_review status and per-version assertion/review audit columns.

ALTER TABLE test_scripts
    DROP CONSTRAINT IF EXISTS test_scripts_status_check;

ALTER TABLE test_scripts
    ADD CONSTRAINT test_scripts_status_check
    CHECK (status IN ('draft', 'requires_review', 'verified', 'archived'));

ALTER TABLE test_script_versions
    ADD COLUMN IF NOT EXISTS assertion_analysis JSONB DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS review_decision VARCHAR(16),
    ADD COLUMN IF NOT EXISTS review_notes TEXT;

ALTER TABLE test_script_versions
    DROP CONSTRAINT IF EXISTS test_script_versions_review_decision_check;

ALTER TABLE test_script_versions
    ADD CONSTRAINT test_script_versions_review_decision_check
    CHECK (review_decision IS NULL OR review_decision IN ('approved', 'rejected'));
