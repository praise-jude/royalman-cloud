-- Website report (royalmancloud.com/website-report): one check of a website for SEO, AI answers, data protection,
-- security and speed, with one overall score. A visitor sees the scores and how many problems each area has; the
-- problems open with the owner's key or once that area's fix is ordered
CREATE TABLE IF NOT EXISTS website_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  score integer,
  result jsonb,
  error text,
  ip_hash text,
  owner_key uuid NOT NULL DEFAULT gen_random_uuid(),
  name text,
  email text,
  phone text,
  lead_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS website_checks_domain ON website_checks (domain, created_at DESC);
CREATE INDEX IF NOT EXISTS website_checks_ip ON website_checks (ip_hash, created_at DESC);
