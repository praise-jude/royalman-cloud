-- Admin Control Center: approval queue + automation policy overrides.

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  risk text NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  dedupe_key text,
  source text NOT NULL DEFAULT 'user' CHECK (source IN ('user', 'automation')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'failed', 'expired')),
  requested_by text NOT NULL,
  requested_by_id uuid,
  decided_by text,
  decided_at timestamptz,
  reason text,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE INDEX approvals_status ON approvals(status, created_at DESC);
CREATE UNIQUE INDEX approvals_open_dedupe ON approvals(dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL;

CREATE TABLE automation_policy (
  action text PRIMARY KEY,
  mode text NOT NULL CHECK (mode IN ('auto', 'approval')),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE vps ADD COLUMN paid_until timestamptz;
ALTER TABLE vps ADD COLUMN suspended_at timestamptz
