CREATE TABLE IF NOT EXISTS weekly_dept_head_pod_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  pod VARCHAR(32) NOT NULL,
  rag_status VARCHAR(16) NOT NULL DEFAULT 'Hijau',
  highlight_main_issue TEXT NOT NULL DEFAULT '',
  resource_issue TEXT NOT NULL DEFAULT '-',
  dept_head_decision TEXT NOT NULL DEFAULT '',
  follow_up TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, week_start, pod)
);

CREATE TABLE IF NOT EXISTS weekly_dept_head_strategic (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  top_cross_pod_risks TEXT NOT NULL DEFAULT '',
  resource_hiring_needs TEXT NOT NULL DEFAULT '',
  pending_go_no_go TEXT NOT NULL DEFAULT '',
  other_notes TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, week_start)
);

CREATE INDEX IF NOT EXISTS idx_weekly_dept_head_pod_ws_week
  ON weekly_dept_head_pod_items(workspace_id, week_start);
