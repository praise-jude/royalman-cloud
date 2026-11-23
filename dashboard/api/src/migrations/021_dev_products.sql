-- Developer products sold by subscription (monthly or yearly), starting with Monitoring Pro.
-- dev_products is the price list (off sale until the owner switches each one on); dev_subscriptions holds what a
-- customer has paid for — a paid 'dev_plan' order item moves paid_until forward, like Website Pro.
CREATE TABLE dev_products (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_monthly bigint NOT NULL CHECK (price_monthly > 0),
  price_annual bigint NOT NULL CHECK (price_annual > 0),
  limits jsonb NOT NULL DEFAULT '{}',
  on_sale boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 100
);
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, sort) VALUES
  ('monitoring_pro', 'Monitoring Pro', 'Up to 50 websites checked every minute, keyword checks, webhook alerts (Slack, Discord, your app), 90 days of history and public status pages.',
   500000, 5000000, '{"monitors": 50, "minInterval": 60, "statusPages": 3, "webhooks": true, "keywords": true, "historyDays": 90}', 10);

CREATE TABLE dev_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES dev_products(id),
  paid_until timestamptz NOT NULL,
  reminded_for timestamptz,          -- the paid_until we last sent a "renew soon" note for
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, product_id)
);

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro', 'dev_plan'));

-- Monitors: a name, how often (seconds), an optional word the page must contain, and paused (over the free limit).
ALTER TABLE uptime_monitors ADD COLUMN name text;
ALTER TABLE uptime_monitors ADD COLUMN interval_s integer NOT NULL DEFAULT 300 CHECK (interval_s IN (60, 120, 300));
ALTER TABLE uptime_monitors ADD COLUMN keyword text;
ALTER TABLE uptime_monitors ADD COLUMN paused boolean NOT NULL DEFAULT false;

-- Every check (kept 90 days) for response-time charts and daily uptime; incidents for the status pages.
CREATE TABLE uptime_checks (
  monitor_id uuid NOT NULL REFERENCES uptime_monitors(id) ON DELETE CASCADE,
  at timestamptz NOT NULL,
  ok boolean NOT NULL,
  ms integer,
  code integer
);
CREATE INDEX uptime_checks_monitor_at ON uptime_checks (monitor_id, at);
CREATE INDEX uptime_checks_at ON uptime_checks (at);

CREATE TABLE uptime_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id uuid NOT NULL REFERENCES uptime_monitors(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  reason text
);
CREATE INDEX uptime_incidents_monitor ON uptime_incidents (monitor_id, started_at DESC);

-- Where a customer's alerts go besides email.
CREATE TABLE uptime_alert_settings (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  email boolean NOT NULL DEFAULT true,
  webhook_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Public status pages: royalmancloud.com/status/<slug>, showing the chosen monitors (Pro only).
CREATE TABLE status_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  title text NOT NULL,
  monitor_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
