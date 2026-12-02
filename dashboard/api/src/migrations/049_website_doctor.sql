-- AI Website Doctor (lib/doctor/*): websites customers watch, the scans run on them, the problems found (only what a
-- real check confirmed), and every repair with its full audit trail. Repairs are a fixed, allow-listed set of actions
-- (lib/doctor/repairs.js) run through the root helper's validated jobs — never free-form AI commands.
CREATE TABLE doctor_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  domain text NOT NULL,
  name text,
  grp text,
  -- the hosting website it is, when we host it (deeper server checks and repairs are possible then)
  hosting_site_id uuid REFERENCES hosting_sites(id) ON DELETE SET NULL,
  -- external sites: proved by a TXT record or a file before private checks (sensitive files) run
  verify_token text NOT NULL,
  verified_at timestamptz,
  interval_min integer NOT NULL DEFAULT 15 CHECK (interval_min IN (5, 15, 30, 60, 1440)),
  status text NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'online', 'offline', 'degraded')),
  health integer,
  response_ms integer,
  last_quick_at timestamptz,
  last_full_at timestamptz,
  down_since timestamptz,
  checks_ok integer NOT NULL DEFAULT 0,
  checks_total integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, domain)
);
CREATE TABLE doctor_scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES doctor_sites(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('quick', 'full')),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  health integer,
  summary jsonb,
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX doctor_scans_site ON doctor_scans (site_id, started_at DESC);
CREATE TABLE doctor_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES doctor_sites(id) ON DELETE CASCADE,
  code text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  title text NOT NULL,
  description text NOT NULL,
  cause text,
  evidence jsonb,
  affected text,
  repair text,
  advice text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  ai_explanation text,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX doctor_issues_open ON doctor_issues (site_id, code) WHERE status = 'open';
CREATE TABLE doctor_repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES doctor_sites(id) ON DELETE CASCADE,
  issue_id uuid REFERENCES doctor_issues(id) ON DELETE SET NULL,
  customer_id uuid NOT NULL,
  code text NOT NULL,
  status text NOT NULL CHECK (status IN ('needs_approval', 'queued', 'running', 'done', 'failed', 'rolled_back', 'cancelled')),
  stage text,
  steps jsonb NOT NULL DEFAULT '[]',
  plan text,
  backup jsonb,
  verified boolean,
  approved_by text,
  approved_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX doctor_repairs_site ON doctor_repairs (site_id, created_at DESC);
CREATE INDEX doctor_repairs_open ON doctor_repairs (status) WHERE status IN ('needs_approval', 'queued', 'running');
