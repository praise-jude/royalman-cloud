-- The owner's own scans (ip_hash 'owner'), with follow-ups.
ALTER TABLE seo_scans ADD COLUMN last_contact_at timestamptz;
ALTER TABLE seo_scans ADD COLUMN follow_ups int NOT NULL DEFAULT 0;
-- replied, paid or no
ALTER TABLE seo_scans ADD COLUMN outcome text;
