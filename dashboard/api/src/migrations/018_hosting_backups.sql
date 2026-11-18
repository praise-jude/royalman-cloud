-- Web hosting H3 (docs/HOSTING.md): backups with restore, traffic, one-click WordPress.
-- Server backups (files + databases), stored outside the account in /srv/hosting-backups/<account>/<file>.
CREATE TABLE hosting_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES hosting_services(id) ON DELETE CASCADE,
  file text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('daily', 'weekly', 'manual', 'safety')),
  size_mb numeric NOT NULL DEFAULT 0,
  databases text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (service_id, file)
);

-- One long job (backup / restore / WordPress) per account at a time; job_error shows the last failure.
ALTER TABLE hosting_services ADD COLUMN job text;
ALTER TABLE hosting_services ADD COLUMN job_started_at timestamptz;
ALTER TABLE hosting_services ADD COLUMN job_error text;
ALTER TABLE hosting_services ADD COLUMN last_backup_at timestamptz;
-- Traffic this calendar month (from the daily usage check), in MB.
ALTER TABLE hosting_services ADD COLUMN traffic_month text;
ALTER TABLE hosting_services ADD COLUMN traffic_mb numeric NOT NULL DEFAULT 0;

-- An app installed on a site (only 'wordpress' for now).
ALTER TABLE hosting_sites ADD COLUMN app text;
ALTER TABLE hosting_sites ADD COLUMN app_status text CHECK (app_status IN ('installing', 'installed', 'failed'));
ALTER TABLE hosting_sites ADD COLUMN app_error text;
