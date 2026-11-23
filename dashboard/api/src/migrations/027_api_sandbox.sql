-- Domain API sandbox: test keys (rc_test_…) use the same /api/v1 endpoints against pretend data — nothing is
-- registered, no real wallet money moves, the registrar is never called. Each customer gets a ₦1,000,000 test
-- balance they can reset at any time.
ALTER TABLE customer_api_keys ADD COLUMN mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'test'));

CREATE TABLE api_sandbox_wallets (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  balance bigint NOT NULL DEFAULT 100000000 CHECK (balance >= 0)
);
CREATE TABLE api_sandbox_domains (
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  nameservers text[] NOT NULL DEFAULT '{}',
  registered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (customer_id, name)
);
CREATE TABLE api_sandbox_orders (
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  idem_key text NOT NULL,
  response jsonb NOT NULL,
  amount bigint NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, idem_key)
);
