CREATE TABLE IF NOT EXISTS manual_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  req_key VARCHAR(64) NOT NULL,
  title VARCHAR(512) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  module VARCHAR(255) NOT NULL DEFAULT '',
  source_doc VARCHAR(255) NOT NULL DEFAULT '',
  priority VARCHAR(32) NOT NULL DEFAULT 'Medium',
  status VARCHAR(32) NOT NULL DEFAULT 'Approved',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_manual_requirements_project_key
  ON manual_requirements(project_id, req_key)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_manual_requirements_project
  ON manual_requirements(project_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS testcase_manual_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requirement_id UUID NOT NULL REFERENCES manual_requirements(id) ON DELETE CASCADE,
  testcase_id UUID NOT NULL REFERENCES testcases(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (requirement_id, testcase_id)
);

CREATE INDEX IF NOT EXISTS idx_testcase_manual_req_req
  ON testcase_manual_requirements(requirement_id);

CREATE INDEX IF NOT EXISTS idx_testcase_manual_req_tc
  ON testcase_manual_requirements(testcase_id);
