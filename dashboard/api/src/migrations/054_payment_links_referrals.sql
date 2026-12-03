-- Payment links (lib/payment-links.js): customers sell with a link; buyers pay by card/transfer through Korapay; the
-- money less our fee lands in the customer's wallet; money that came in through links can be withdrawn to the
-- customer's own bank account after staff approve it. Referral rewards (lib/referrals.js). Both off until switched on.

CREATE TABLE payment_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  description text,
  amount bigint,                         -- kobo; NULL = the buyer types the amount
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_links_customer ON payment_links (customer_id, created_at DESC);

CREATE TABLE payment_link_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES payment_links(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reference text NOT NULL UNIQUE,
  amount bigint NOT NULL,                -- what the buyer pays (kobo)
  fee bigint NOT NULL,                   -- ours, taken from it
  payer_name text NOT NULL,
  payer_email text NOT NULL,
  payer_phone text,
  note text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_link_payments_pending ON payment_link_payments (created_at) WHERE status = 'pending';
CREATE INDEX payment_link_payments_customer ON payment_link_payments (customer_id, created_at DESC);

CREATE TABLE wallet_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount bigint NOT NULL,                -- sent to the bank (kobo)
  fee bigint NOT NULL,
  bank_code text NOT NULL,
  bank_name text NOT NULL,
  account_number text NOT NULL,
  account_name text NOT NULL,            -- as the bank resolved it
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'paid', 'rejected', 'failed')),
  note text,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wallet_withdrawals_status ON wallet_withdrawals (status, created_at);

ALTER TABLE customers ADD COLUMN referral_code text UNIQUE;
ALTER TABLE customers ADD COLUMN referred_by uuid REFERENCES customers(id) ON DELETE SET NULL;
CREATE TABLE referral_rewards (
  referred_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,   -- one reward per new customer, ever
  referrer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  amount bigint NOT NULL,                -- paid to each of the two
  created_at timestamptz NOT NULL DEFAULT now()
);
