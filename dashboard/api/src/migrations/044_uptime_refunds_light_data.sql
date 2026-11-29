-- Uptime promise with automatic refunds (lib/hosting-uptime.js): every hosting website is checked every 2 minutes
-- through the internet (Cloudflare → server → nginx, not the customer's own code). An outage is 2 failed checks in a
-- row. If a month's uptime is under the promise, the wallet is credited by itself on the 1st of the next month.
ALTER TABLE hosting_sites ADD COLUMN up_fails integer NOT NULL DEFAULT 0;
ALTER TABLE hosting_sites ADD COLUMN up_fail_since timestamptz;
ALTER TABLE hosting_sites ADD COLUMN up_checked_at timestamptz;
CREATE TABLE hosting_outages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES hosting_sites(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES hosting_services(id) ON DELETE CASCADE,
  -- check: the site stopped answering; server: the whole server (or its checker) was down
  cause text NOT NULL CHECK (cause IN ('check', 'server')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz
);
CREATE INDEX hosting_outages_service ON hosting_outages (service_id, started_at);
CREATE UNIQUE INDEX hosting_outages_open ON hosting_outages (site_id) WHERE ended_at IS NULL;
CREATE TABLE hosting_sla_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES hosting_services(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  month text NOT NULL,
  downtime_min integer NOT NULL,
  uptime_pct numeric NOT NULL,
  credit_pct integer NOT NULL,
  credit_kobo bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (service_id, month)
);
ALTER TABLE wallet_tx DROP CONSTRAINT IF EXISTS wallet_tx_kind_check;
ALTER TABLE wallet_tx ADD CONSTRAINT wallet_tx_kind_check CHECK (kind IN ('topup', 'charge', 'refund', 'adjust', 'credit'));
ALTER TABLE wallet_tx ADD COLUMN sla_credit_id uuid UNIQUE;

-- Light-data websites: images shrunk on every deploy from GitHub (on unless the customer turns it off), and a
-- "loads fast on 3G" score from the page's real weight (lib/page-weight.js).
ALTER TABLE hosting_sites ADD COLUMN git_images boolean NOT NULL DEFAULT true;
ALTER TABLE hosting_sites ADD COLUMN weight jsonb;
ALTER TABLE hosting_sites ADD COLUMN weight_at timestamptz;
-- A bank transfer to the customer's own account number tops the wallet up once (lib/virtual-accounts.js).
ALTER TABLE wallet_tx ADD COLUMN transfer_ref text UNIQUE;
