-- Pay by bank transfer to your own account number (lib/virtual-accounts.js): Korapay gives each customer a permanent
-- Nigerian bank account; money sent to it tops up their Royalman wallet by itself. The BVN Korapay needs (CBN rule
-- for permanent accounts) is passed straight to Korapay and never stored here.
CREATE TABLE virtual_accounts (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  account_reference text NOT NULL UNIQUE,
  account_number text NOT NULL,
  account_name text NOT NULL,
  bank_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
