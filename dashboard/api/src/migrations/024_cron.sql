-- Cron jobs & webhooks (lib/cron.js runs them, portal/cron.js is the customer API).
-- Free: 2 jobs at most hourly, 1 webhook inbox, 3 days of history. Cron Pro (off sale until switched on):
-- 50 jobs down to every minute, retries, 10 inboxes with forwarding retries, 30 days of history.
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, kind, sort) VALUES
  ('cron_pro', 'Cron & Webhooks Pro', 'Up to 50 scheduled jobs (as often as every minute) with retries and failure alerts, 10 webhook inboxes that store and forward every request, and 30 days of history.',
   300000, 3000000, '{"jobs": 50, "minGapMinutes": 1, "inboxes": 10, "historyDays": 30, "retries": 2}', 'subscription', 30)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE cron_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  url text NOT NULL,
  method text NOT NULL DEFAULT 'GET' CHECK (method IN ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD')),
  headers_sealed text,                 -- request headers (may hold tokens), encrypted with the server's sealer
  body text,
  schedule text NOT NULL,              -- five-field cron expression, Nigeria time
  paused boolean NOT NULL DEFAULT false,
  next_run_at timestamptz,
  running_since timestamptz,           -- claimed by a worker (stale claims are retaken after 5 minutes)
  last_run_at timestamptz,
  last_status integer,
  last_ok boolean,
  fails integer NOT NULL DEFAULT 0,    -- runs failed in a row; the customer is emailed on the first and on recovery
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cron_jobs_due ON cron_jobs (next_run_at) WHERE NOT paused;

CREATE TABLE cron_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES cron_jobs(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ms integer,
  status integer,
  ok boolean NOT NULL,
  attempts integer NOT NULL DEFAULT 1,
  error text,
  response text                        -- first 1 KB of the answer
);
CREATE INDEX cron_runs_job ON cron_runs (job_id, started_at DESC);

CREATE TABLE webhook_inboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  token text NOT NULL UNIQUE,          -- the secret part of https://royalmancloud.com/api/hooks/<token>
  forward_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inbox_id uuid NOT NULL REFERENCES webhook_inboxes(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL,
  query text,
  headers jsonb NOT NULL DEFAULT '{}',
  body_b64 text,                       -- the raw body (≤ 256 KB), base64
  size integer NOT NULL DEFAULT 0,
  ip text,
  forward_state text NOT NULL DEFAULT 'none' CHECK (forward_state IN ('none', 'pending', 'ok', 'failed')),
  forward_attempts integer NOT NULL DEFAULT 0,
  forward_status integer,
  forward_error text,
  next_attempt_at timestamptz
);
CREATE INDEX webhook_events_inbox ON webhook_events (inbox_id, received_at DESC);
CREATE INDEX webhook_events_due ON webhook_events (next_attempt_at) WHERE forward_state = 'pending';
