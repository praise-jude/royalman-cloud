-- Uptime monitoring: a customer lists up to 5 websites; the admin worker checks each one every 5 minutes
-- (lib/uptime.js) and emails the customer when a site goes down and when it comes back.
CREATE TABLE uptime_monitors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  url text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'up', 'down')),
  fails integer NOT NULL DEFAULT 0,            -- failed checks in a row; "down" (and the email) after 2
  last_checked_at timestamptz,
  last_code integer,
  last_ms integer,
  last_error text,
  down_since timestamptz,
  checks integer NOT NULL DEFAULT 0,           -- for the uptime percentage since the monitor was added
  checks_up integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, url)
);
CREATE INDEX uptime_monitors_due ON uptime_monitors (last_checked_at NULLS FIRST);
