ALTER TABLE weekly_qa_entries
  ADD COLUMN IF NOT EXISTS report_date DATE;
