-- SSL certificates through GoGetSSL (lib/ssl-orders.js). A paid ssl-* service becomes one row here: the key and CSR
-- are made on our server (the key sealed with age, downloadable only by the customer), the order goes to GoGetSSL,
-- the domain is proved (HTTP file placed by us for domains we host; email or DNS chosen by the customer otherwise)
-- and the issued certificate is kept for download.
CREATE TABLE ssl_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  package_id text NOT NULL,
  product_id integer NOT NULL,
  domain text NOT NULL,
  -- needs_details: the customer picks how to prove the domain · ready: about to be ordered · waiting_funds: our
  -- GoGetSSL balance is too low (owner alerted) · validating: ordered, waiting for the proof · issued · failed
  status text NOT NULL DEFAULT 'needs_details' CHECK (status IN ('needs_details', 'ready', 'waiting_funds', 'validating', 'issued', 'failed')),
  dcv_method text CHECK (dcv_method IN ('email', 'http', 'dns')),
  approver_email text,
  hosted_account text,
  csr text,
  key_enc text,
  supplier_order_id text,
  validation jsonb,
  dcv_placed_at timestamptz,
  crt text,
  ca text,
  valid_from timestamptz,
  valid_till timestamptz,
  error text,
  raw jsonb,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ssl_orders_customer ON ssl_orders (customer_id, created_at DESC);
CREATE UNIQUE INDEX ssl_orders_one_open ON ssl_orders (request_id) WHERE status <> 'issued' AND status <> 'failed';
-- Owner, 2026-11-30: Wildcard SSL is GoGetSSL's wildcard ($60) at ₦115,000 (₦95,000 was below Sectigo's cost).
UPDATE service_packages SET price = 11500000 WHERE id = 'ssl-wildcard';
