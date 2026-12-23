-- Money a customer owes Royalman (e.g. a service started on part payment, the rest paid later in cash or by transfer).
-- Kept apart from the wallet on purpose: the wallet is the customer's money to spend, money owed is never spendable.
-- Set by the team in Admin → Customer wallets, the customer sees it in Account → Wallet.
-- owed: kobo
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS owed bigint NOT NULL DEFAULT 0 CHECK (owed >= 0);

CREATE TABLE IF NOT EXISTS debt_tx (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount bigint NOT NULL CHECK (amount <> 0),          -- kobo: + the customer owes more, − a payment received
  kind text NOT NULL CHECK (kind IN ('owed', 'paid', 'from_wallet')),
  description text NOT NULL,
  owed_after bigint NOT NULL CHECK (owed_after >= 0),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS debt_tx_customer ON debt_tx (customer_id, created_at DESC);
