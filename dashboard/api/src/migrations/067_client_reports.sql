-- Website reports the owner sends to clients (lib/client-reports.js): score, competitor, before and after, speed,
-- hacked-site check and Google positions. `monthly` makes a new one every 30 days and emails it by itself.
CREATE TABLE client_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,               -- the private link the client opens
  domain text NOT NULL,
  competitor text,
  client_name text NOT NULL DEFAULT '',
  email text,
  full_detail boolean NOT NULL DEFAULT false, -- name the problems (the client has paid), else only count them
  monthly boolean NOT NULL DEFAULT false,
  auto boolean NOT NULL DEFAULT false,        -- made by the monthly worker, so it emails it too
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  score integer,
  data jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX client_reports_domain ON client_reports (domain, created_at DESC);
