-- Data Validation module: UI vs Reference Data suites, runs, and keyset-paginated diff items (V177).

CREATE TABLE IF NOT EXISTS data_validation_suites (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        VARCHAR(255) NOT NULL,
    description TEXT,
    data_mode   VARCHAR(16) NOT NULL DEFAULT 'table',
    config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at  TIMESTAMPTZ,
    CONSTRAINT dv_suites_data_mode_check CHECK (data_mode IN ('table', 'kpi'))
);

CREATE INDEX IF NOT EXISTS idx_dv_suites_project_active
    ON data_validation_suites (project_id, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS data_validation_runs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    suite_id              UUID NOT NULL REFERENCES data_validation_suites(id) ON DELETE CASCADE,
    project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status                VARCHAR(16) NOT NULL DEFAULT 'draft',
    ui_source_type        VARCHAR(16) NOT NULL,
    ref_source_type       VARCHAR(16) NOT NULL,
    ui_source_meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
    ref_source_meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
    config_snapshot_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    extracted_payload_key TEXT,
    preview_sample_json   JSONB,
    summary_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message         TEXT,
    created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at          TIMESTAMPTZ,
    CONSTRAINT dv_runs_status_check CHECK (
        status IN ('draft', 'processing', 'passed', 'failed', 'error')
    ),
    CONSTRAINT dv_runs_ui_source_check CHECK (
        ui_source_type IN ('excel', 'csv', 'screenshot')
    ),
    CONSTRAINT dv_runs_ref_source_check CHECK (
        ref_source_type IN ('excel', 'csv', 'screenshot')
    )
);

CREATE INDEX IF NOT EXISTS idx_dv_runs_suite_created
    ON data_validation_runs (suite_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_dv_runs_project_created
    ON data_validation_runs (project_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS data_validation_diff_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id        UUID NOT NULL REFERENCES data_validation_runs(id) ON DELETE CASCADE,
    project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    seq_no        INT NOT NULL,
    row_key       TEXT NOT NULL,
    status        VARCHAR(24) NOT NULL,
    triage_status VARCHAR(24) NOT NULL DEFAULT 'open',
    bug_id        UUID REFERENCES bugs(id) ON DELETE SET NULL,
    ui_values     JSONB NOT NULL DEFAULT '{}'::jsonb,
    ref_values    JSONB NOT NULL DEFAULT '{}'::jsonb,
    field_diffs   JSONB NOT NULL DEFAULT '[]'::jsonb,
    CONSTRAINT dv_diff_items_status_check CHECK (
        status IN ('matched', 'mismatch', 'missing_in_ui', 'extra_in_ui')
    ),
    CONSTRAINT dv_diff_items_triage_check CHECK (
        triage_status IN ('open', 'accepted', 'bug_created')
    )
);

CREATE INDEX IF NOT EXISTS idx_dv_diff_items_run_seq
    ON data_validation_diff_items (run_id, seq_no ASC);

CREATE INDEX IF NOT EXISTS idx_dv_diff_items_run_status_seq
    ON data_validation_diff_items (run_id, status, seq_no ASC);
