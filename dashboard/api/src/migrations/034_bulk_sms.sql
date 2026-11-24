-- Bulk SMS (lib/sms.js) through Termii, paid per message page from the naira wallet.
CREATE TABLE sms_senders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  sender_id text NOT NULL,
  usecase text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, sender_id)
);

CREATE TABLE sms_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  idem_key text NOT NULL,
  sender text NOT NULL,
  message text NOT NULL,
  recipients integer NOT NULL,
  pages integer NOT NULL,
  cost bigint NOT NULL,                 -- kobo charged
  sent integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  refunded bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'partial', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idem_key)
);
CREATE INDEX sms_campaigns_customer ON sms_campaigns (customer_id, created_at DESC);

-- Off until the owner has a Termii account. Price per message page per recipient (kobo); Termii's 'dnd' route also
-- reaches numbers on Do-Not-Disturb, 'generic' is cheaper but skips them.
INSERT INTO settings (key, value) VALUES ('sms', '{"on_sale": false, "price_kobo_per_page": 500, "channel": "dnd"}') ON CONFLICT (key) DO NOTHING;
