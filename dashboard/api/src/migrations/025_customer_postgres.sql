-- Managed PostgreSQL for customers on the separate customer instance (scripts/linux/pg-customers-setup.sh, port 5433).
-- Free: 1 database, 100 MB, 5 connections. Plans (off sale until switched on) raise the count, size and connections.
-- A database over its plan's size stops taking NEW connections until it is back under (or the plan is upgraded);
-- nothing is deleted. Passwords are never stored: shown once when created or reset.
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, kind, sort) VALUES
  ('postgres_starter', 'PostgreSQL Starter', 'Up to 3 PostgreSQL 16 databases, 2 GB in total, 20 connections each, nightly backups, encrypted connections.',
   300000, 3000000, '{"databases": 3, "storageMb": 2048, "connections": 20}', 'subscription', 40),
  ('postgres_pro', 'PostgreSQL Pro', 'Up to 10 PostgreSQL 16 databases, 10 GB in total, 50 connections each, nightly backups, encrypted connections.',
   900000, 9000000, '{"databases": 10, "storageMb": 10240, "connections": 50}', 'subscription', 41)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE customer_databases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  label text NOT NULL,
  name text NOT NULL UNIQUE,           -- database and login name on the customer instance: c_<8 random>_<label>
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'over_limit', 'blocked')),
  size_bytes bigint NOT NULL DEFAULT 0,
  size_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_databases_customer ON customer_databases (customer_id);
