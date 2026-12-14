CREATE TABLE IF NOT EXISTS weekly_qa_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  qa_name TEXT NOT NULL,
  week_start DATE NOT NULL,
  pod VARCHAR(32) NOT NULL,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  project_name TEXT NOT NULL,
  task_summary TEXT NOT NULL DEFAULT '',
  test_cases_executed INT NOT NULL DEFAULT 0,
  defect_critical INT NOT NULL DEFAULT 0,
  defect_major INT NOT NULL DEFAULT 0,
  defect_minor INT NOT NULL DEFAULT 0,
  blocker_risk TEXT NOT NULL DEFAULT '',
  progress_percent INT NOT NULL DEFAULT 0,
  needs_escalation BOOLEAN NOT NULL DEFAULT false,
  notes TEXT NOT NULL DEFAULT '',
  next_week_plan TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS weekly_pod_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  pod VARCHAR(32) NOT NULL,
  pic_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  pic_name TEXT NOT NULL DEFAULT '',
  active_members TEXT NOT NULL DEFAULT '',
  total_test_cases INT NOT NULL DEFAULT 0,
  defect_critical INT NOT NULL DEFAULT 0,
  defect_major INT NOT NULL DEFAULT 0,
  defect_minor INT NOT NULL DEFAULT 0,
  rag_status VARCHAR(16) NOT NULL DEFAULT 'Hijau',
  main_risk_highlight TEXT NOT NULL DEFAULT '',
  needs_lead_decision BOOLEAN NOT NULL DEFAULT false,
  next_week_plan TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, week_start, pod)
);

CREATE INDEX IF NOT EXISTS idx_weekly_qa_entries_ws_week
  ON weekly_qa_entries(workspace_id, week_start, pod);

CREATE INDEX IF NOT EXISTS idx_weekly_pod_summaries_ws_week
  ON weekly_pod_summaries(workspace_id, week_start);
