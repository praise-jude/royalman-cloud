-- Domain & DNS API for developers: API keys, a naira wallet (topped up with Korapay, spent on domains by the API),
-- and the product switch. Usage products have no fixed price — customers pay per domain from their wallet.
ALTER TABLE dev_products ADD COLUMN kind text NOT NULL DEFAULT 'subscription' CHECK (kind IN ('subscription', 'usage'));
ALTER TABLE dev_products DROP CONSTRAINT dev_products_price_monthly_check;
ALTER TABLE dev_products DROP CONSTRAINT dev_products_price_annual_check;
ALTER TABLE dev_products ADD CONSTRAINT dev_products_prices_check CHECK (kind = 'usage' OR (price_monthly > 0 AND price_annual > 0));
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, kind, sort) VALUES
  ('domain_api', 'Domain & DNS API', 'Check, register and renew .com, .com.ng, .ng and more from your own app, and manage nameservers. Pay per domain from a naira wallet.',
   0, 0, '{"requestsPerMinute": 60, "keys": 5}', 'usage', 20);

CREATE TABLE customer_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL,               -- first characters, shown in the account so a key can be recognised
  key_hash text NOT NULL UNIQUE,      -- sha256 of the key; the key itself is shown once and never stored
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX customer_api_keys_customer ON customer_api_keys (customer_id);

CREATE TABLE wallets (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  balance bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),   -- kobo
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wallet_tx (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount bigint NOT NULL,             -- kobo; + top-up / refund, − spent
  kind text NOT NULL CHECK (kind IN ('topup', 'charge', 'refund', 'adjust')),
  description text NOT NULL,
  invoice_id uuid REFERENCES invoices(id),
  order_item_id uuid REFERENCES order_items(id),
  balance_after bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_tx_customer ON wallet_tx (customer_id, created_at DESC);
-- One charge per invoice, one credit per top-up order line: a retried request can never charge or credit twice.
CREATE UNIQUE INDEX wallet_tx_one_charge ON wallet_tx (invoice_id) WHERE kind = 'charge';
CREATE UNIQUE INDEX wallet_tx_one_topup ON wallet_tx (order_item_id) WHERE kind = 'topup';

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro', 'dev_plan', 'wallet_topup'));
