-- Form Request Register & atomic monthly numbering counters (V185).
-- Supports XXX/QA/FR/MM/YYYY sequential numbering across projects.

CREATE TABLE IF NOT EXISTS form_request_counters (
  period     VARCHAR(7) PRIMARY KEY, -- YYYY-MM (registration month)
  last_seq   INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS form_requests (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id                  UUID REFERENCES projects(id) ON DELETE SET NULL,
  period                      VARCHAR(7) NOT NULL, -- YYYY-MM
  seq_no                      INTEGER NOT NULL,
  request_number              VARCHAR(64) NOT NULL,
  request_name                TEXT NOT NULL,
  request_type                VARCHAR(32) NOT NULL DEFAULT 'Project',
  request_by                  TEXT,
  pic_qa                      TEXT,
  start_date                  TEXT,
  end_date                    TEXT,
  status                      VARCHAR(32) NOT NULL DEFAULT 'Open',
  notes                       TEXT,
  original_pdf_name           TEXT,
  original_pdf_storage_path   TEXT,
  stamped_pdf_storage_path    TEXT,
  stamp_x                     DOUBLE PRECISION,
  stamp_y                     DOUBLE PRECISION,
  stamp_font_size             DOUBLE PRECISION,
  extracted_metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_form_requests_number UNIQUE (request_number),
  CONSTRAINT uq_form_requests_period_seq UNIQUE (period, seq_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_form_requests_project_id
  ON form_requests (project_id)
  WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_form_requests_period_seq
  ON form_requests (period DESC, seq_no DESC);
