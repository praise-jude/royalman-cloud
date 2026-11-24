-- Virtual phone numbers (lib/numbers.js). A customer rents a number monthly and receives texts on it: each SMS is
-- kept in their account and emailed to them. Bought through the cart (order item kind 'number'); the admin service
-- orders the number from the carrier (Telnyx) after payment and runs renewals.
CREATE TABLE number_products (
  id text PRIMARY KEY,
  name text NOT NULL,
  country text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_ngn integer NOT NULL,
  on_sale boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0
);
-- Telnyx US local number ≈ $1/month + $0.004 per text received. Off until the owner switches it on.
INSERT INTO number_products (id, name, country, description, price_ngn, on_sale, sort)
VALUES ('us-local', 'US phone number', 'US', 'A real +1 United States number that receives texts (SMS). Texts appear in your account and are emailed to you.', 5000, false, 1);

CREATE TABLE phone_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  product_id text NOT NULL REFERENCES number_products(id),
  order_item_id uuid UNIQUE,
  area_code text,
  e164 text,
  provider text NOT NULL DEFAULT 'telnyx',
  provider_id text,
  status text NOT NULL DEFAULT 'queued',  -- queued · provisioning · active · suspended · released · failed
  paid_until timestamptz,
  email_sms boolean NOT NULL DEFAULT true,
  reminded_for timestamptz,
  suspended_at timestamptz,
  released_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX phone_numbers_live_e164 ON phone_numbers (e164) WHERE status NOT IN ('released', 'failed');
CREATE INDEX phone_numbers_customer ON phone_numbers (customer_id);

CREATE TABLE number_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number_id uuid NOT NULL REFERENCES phone_numbers(id) ON DELETE CASCADE,
  from_number text NOT NULL,
  body text NOT NULL,
  provider_msg_id text UNIQUE,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX number_messages_number ON number_messages (number_id, received_at DESC);

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro', 'dev_plan', 'wallet_topup', 'vps', 'number'));
