-- Discount codes for ads and promotions (lib/discounts.js). A code takes a percentage off eligible items at
-- checkout, never below what an item costs us (its wholesale cost) and never on wallet top-ups.
CREATE TABLE discount_codes (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{3,20}$'),
  percent integer NOT NULL CHECK (percent BETWEEN 1 AND 90),
  first_order_only boolean NOT NULL DEFAULT true,
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  uses integer NOT NULL DEFAULT 0,
  expires_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE orders ADD COLUMN discount bigint NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN discount_code text REFERENCES discount_codes(code);
