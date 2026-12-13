-- Multi-artifact task support for Asisten QA Tasks (test_cases, requirements, etc.).

ALTER TABLE ai_generation_requests
  ADD COLUMN IF NOT EXISTS task_type VARCHAR(48) NOT NULL DEFAULT 'test_cases';

ALTER TABLE ai_generation_requests
  ADD COLUMN IF NOT EXISTS artifact_payload JSONB NOT NULL DEFAULT '[]'::jsonb;
