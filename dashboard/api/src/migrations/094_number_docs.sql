-- UK numbers need the holder's papers before the carrier hands one out (Telnyx regulatory requirements for GB mobile:
-- name and phone, a street address, an ID or company certificate, a proof of address from the last 3 months, a
-- use-case note and, for a business, its website). A paid UK order waits in 'needs_docs' until the customer sends
-- them; we send them to Telnyx for approval, then order the number ('queued' → 'active'). Declined → the customer
-- fixes them; they can cancel any time before the number is live and get the money back in their wallet.
ALTER TABLE number_products ADD COLUMN IF NOT EXISTS needs_docs boolean NOT NULL DEFAULT false;
UPDATE number_products SET needs_docs = true,
  description = 'A real +44 United Kingdom mobile number in your name. Receives texts (SMS) in your account and by email, with voicemail and call forwarding. Needs your ID and proof of address (UK rules).'
  WHERE id = 'gb-mobile';

CREATE TABLE IF NOT EXISTS number_docs (
  number_id uuid PRIMARY KEY REFERENCES phone_numbers(id) ON DELETE CASCADE,
  holder text NOT NULL CHECK (holder IN ('person', 'business')),
  first_name text NOT NULL,
  last_name text NOT NULL,
  business_name text,
  contact_phone text NOT NULL,
  website text,
  use_case text NOT NULL,
  street text NOT NULL,
  street2 text,
  city text NOT NULL,
  region text,
  postcode text,
  country text NOT NULL,                 -- ISO alpha-2
  -- The two files, sealed (age) while they wait to be sent; wiped once the carrier has approved them.
  id_doc text, id_doc_name text,
  address_doc text, address_doc_name text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'pending', 'approved', 'declined')),
  group_id text,                         -- carrier's requirement group
  feedback text,                         -- why the carrier declined, shown to the customer
  error text,                            -- our side couldn't send them (retried)
  tries integer NOT NULL DEFAULT 0,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  decided_at timestamptz,
  checked_at timestamptz
);
CREATE INDEX IF NOT EXISTS number_docs_status ON number_docs (status);
