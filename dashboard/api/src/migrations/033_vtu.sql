-- Airtime, data, TV and electricity (lib/vtu.js), paid from the customer's naira wallet and delivered by VTpass.
-- The wallet is charged first; a failed purchase is refunded to the wallet straight away; an unclear one is
-- re-checked with VTpass until it settles.
CREATE TABLE vtu_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  idem_key text NOT NULL,
  request_id text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('airtime', 'data', 'tv', 'electricity')),
  service_id text NOT NULL,
  target text NOT NULL,                 -- phone number, smartcard or meter number
  phone text,
  variation_code text,
  description text NOT NULL,
  amount bigint NOT NULL,               -- kobo, value delivered
  fee bigint NOT NULL DEFAULT 0,        -- kobo, our convenience fee
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed', 'refunded')),
  provider_txn text,
  token text,                           -- electricity token
  customer_name text,
  checks integer NOT NULL DEFAULT 0,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idem_key)
);
CREATE INDEX vtu_orders_pending ON vtu_orders (created_at) WHERE status = 'pending';
CREATE INDEX vtu_orders_customer ON vtu_orders (customer_id, created_at DESC);

-- Off until the owner has a VTpass account and switches it on. bill_fee: added to TV and electricity payments.
INSERT INTO settings (key, value) VALUES ('vtu', '{"on_sale": false, "bill_fee_kobo": 10000}') ON CONFLICT (key) DO NOTHING;
