-- Abandoned-cart reminders: a signed-in customer's cart is kept on the server too (the browser keeps the real one), so
-- we can remind them an hour after they leave it and they can pick it up on another device.
CREATE TABLE IF NOT EXISTS saved_carts (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  items jsonb NOT NULL,
  labels text[] NOT NULL DEFAULT '{}',
  estimate_kobo bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  reminded_at timestamptz
);
CREATE INDEX IF NOT EXISTS saved_carts_due ON saved_carts (updated_at) WHERE reminded_at IS NULL;

-- Follow-ups can now also be "left items in the cart".
ALTER TABLE followups DROP CONSTRAINT IF EXISTS followups_kind_check;
ALTER TABLE followups ADD CONSTRAINT followups_kind_check CHECK (kind IN ('unpaid', 'no_order', 'cart'));
