-- In-depth audit "Check again": the first result is kept as "before the repair", the latest is the main result.
ALTER TABLE website_audits ADD COLUMN IF NOT EXISTS before jsonb;
ALTER TABLE website_audits ADD COLUMN IF NOT EXISTS rechecked_at timestamptz;
ALTER TABLE website_audits ADD COLUMN IF NOT EXISTS recheck_status text;
ALTER TABLE website_audits ADD COLUMN IF NOT EXISTS recheck_error text;
ALTER TABLE website_audits ADD COLUMN IF NOT EXISTS recheck_started_at timestamptz;
