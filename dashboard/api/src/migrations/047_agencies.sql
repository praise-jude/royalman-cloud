-- Agency / reseller mode (lib/agency.js): a web designer gets a branded page (royalmancloud.com/a/<slug>); clients who
-- sign up there are theirs. Clients pay the agency's price (our price + the agency's markup) to Royalman; once an
-- order is paid, the markup goes into the agency's wallet by itself. The owner approves each agency first.
CREATE TABLE agencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  logo_url text,
  color text,
  whatsapp text,
  email text,
  markup_pct integer NOT NULL DEFAULT 20 CHECK (markup_pct BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE customers ADD COLUMN agency_id uuid REFERENCES agencies(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN agency_id uuid REFERENCES agencies(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN agency_commission bigint NOT NULL DEFAULT 0;
ALTER TABLE wallet_tx ADD COLUMN agency_order_id uuid UNIQUE;
