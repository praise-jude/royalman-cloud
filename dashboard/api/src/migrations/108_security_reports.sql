-- Monthly security report (lib/security-reports.js): on the 1st of each month, customers with uptime monitors get one
-- email covering last month for each website: uptime, outages, the SSL certificate and the security checks. On by
-- default; turned off on the Monitoring page. Additive only.
ALTER TABLE uptime_alert_settings ADD COLUMN IF NOT EXISTS security_report boolean NOT NULL DEFAULT true;
