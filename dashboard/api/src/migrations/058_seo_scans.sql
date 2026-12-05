-- Free website SEO scan on royalmancloud.com/seo-scan (lib/seo-scan.js): anyone can check a website; those who
-- leave their details become leads in Admin → SEO engine.
CREATE TABLE seo_scans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain      text NOT NULL,
  status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  score       int,
  result      jsonb,
  error       text,
  ip_hash     text,
  name        text,
  email       text,
  phone       text,
  lead_at     timestamptz,
  contacted   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX seo_scans_domain ON seo_scans (domain, created_at DESC);
CREATE INDEX seo_scans_ip ON seo_scans (ip_hash, created_at DESC);
