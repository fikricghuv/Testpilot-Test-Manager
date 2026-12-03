ALTER TABLE users
  ADD COLUMN IF NOT EXISTS signature_data_url TEXT;

CREATE TABLE IF NOT EXISTS document_signature_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_type VARCHAR(64) NOT NULL,
  doc_id VARCHAR(128) NOT NULL,
  doc_title TEXT NOT NULL DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'draft',
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_at TIMESTAMPTZ,
  rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, doc_type, doc_id)
);

CREATE TABLE IF NOT EXISTS document_signature_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES document_signature_workflows(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  slot_key VARCHAR(64) NOT NULL,
  slot_label VARCHAR(128) NOT NULL,
  role_label VARCHAR(128) NOT NULL DEFAULT '',
  assigned_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  signed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  signed_name TEXT,
  signature_data_url TEXT,
  signed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  UNIQUE (workflow_id, step_order)
);

CREATE INDEX IF NOT EXISTS idx_doc_sig_workflows_project
  ON document_signature_workflows(project_id, doc_type, doc_id);

CREATE INDEX IF NOT EXISTS idx_doc_sig_steps_assigned
  ON document_signature_steps(assigned_user_id, status);
