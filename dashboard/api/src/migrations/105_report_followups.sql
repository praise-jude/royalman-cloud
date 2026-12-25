-- Website Report follow-ups (lib/report-followups.js): when each of the two emails went, and "stop" from the email's link.
ALTER TABLE website_checks ADD COLUMN IF NOT EXISTS followup1_at timestamptz;
ALTER TABLE website_checks ADD COLUMN IF NOT EXISTS followup2_at timestamptz;
ALTER TABLE website_checks ADD COLUMN IF NOT EXISTS followup_stop_at timestamptz;
CREATE INDEX IF NOT EXISTS website_checks_leads ON website_checks (lead_at) WHERE lead_at IS NOT NULL;
-- Off until the owner switches it on in Admin → Follow-ups.
INSERT INTO settings (key, value) VALUES ('report_followups', '{"enabled": false}') ON CONFLICT (key) DO NOTHING;
