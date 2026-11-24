-- More countries for virtual numbers, and call forwarding to the customer's own phone (lib/numbers.js).
ALTER TABLE number_products ADD COLUMN IF NOT EXISTS number_type text NOT NULL DEFAULT 'local';
-- Telnyx: Canada local ≈ $1/month (like US), UK mobile ≈ $2/month. Canada follows the US price; UK stays off until tested.
INSERT INTO number_products (id, name, country, description, price_ngn, on_sale, sort, number_type) VALUES
('ca-local', 'Canada phone number', 'CA', 'A real +1 Canadian number that receives texts (SMS). Texts appear in your account and are emailed to you.', 5000, true, 2, 'local'),
('gb-mobile', 'UK phone number', 'GB', 'A real +44 United Kingdom mobile number that receives texts (SMS). Texts appear in your account and are emailed to you.', 7500, false, 3, 'mobile')
ON CONFLICT (id) DO NOTHING;

-- Call forwarding: calls to the number ring the customer's own phone. Minutes are paid from the naira wallet,
-- read from the carrier's call records; forwarding switches off when the wallet can't cover another minute.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS forward_to text;
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS forwarding boolean NOT NULL DEFAULT false;
CREATE TABLE number_calls (
  id text PRIMARY KEY,                    -- carrier's call record id
  number_id uuid NOT NULL REFERENCES phone_numbers(id) ON DELETE CASCADE,
  from_number text,
  started_at timestamptz,
  seconds integer NOT NULL DEFAULT 0,
  minutes integer NOT NULL DEFAULT 0,     -- billed (rounded up)
  charged bigint NOT NULL DEFAULT 0,      -- kobo
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX number_calls_number ON number_calls (number_id, started_at DESC);
-- Price per forwarded minute (kobo); off until the owner sets it from a real test call's cost.
INSERT INTO settings (key, value) VALUES ('number_calls', '{"on_sale": false, "per_minute_kobo": 50000}') ON CONFLICT (key) DO NOTHING;
