-- Keyset pagination & sequential-scan reduction indexes (V176).
-- Targets:
--   1. attachments: eliminate full seq scan on organization storage quota sum (plan-limits.service.ts)
--   2. knowledge_documents: index active folder and project listings ordered by updated_at DESC
--   3. cycles: index active project+status and plan_id lookups
--   4. cycle_items: ordered partial index for keyset pagination on GET /api/cycles/:id/executions
--   5. testcases: ordered partial index for keyset pagination on GET /api/projects/:id/testcases

CREATE INDEX IF NOT EXISTS idx_attachments_project_active
  ON attachments (project_id) INCLUDE (file_size)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_folder_active
  ON knowledge_documents (folder_id, updated_at DESC)
  WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_project_active
  ON knowledge_documents (project_id, updated_at DESC)
  WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_cycles_project_status_active
  ON cycles (project_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_cycles_plan_active
  ON cycles (plan_id)
  WHERE deleted_at IS NULL AND plan_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cycle_items_cycle_order_active
  ON cycle_items (cycle_id, position ASC, created_at ASC, id ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_testcases_project_created_active
  ON testcases (project_id, created_at ASC, id ASC)
  WHERE deleted_at IS NULL;
