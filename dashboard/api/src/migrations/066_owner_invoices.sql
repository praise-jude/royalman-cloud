-- Invoices the owner writes for any client (SEO, Website Doctor, websites, anything), with or without an account.
-- Separate from `invoices`, which belong to online orders paid through Korapay.
CREATE TABLE owner_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq serial,
  client_name text NOT NULL,
  client_email text NOT NULL,
  items jsonb NOT NULL,                        -- [{ "description": text, "amount": kobo }]
  total bigint NOT NULL,                       -- kobo
  pay_note text NOT NULL DEFAULT '',           -- how to pay: bank account or link
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  paid_at timestamptz
);
