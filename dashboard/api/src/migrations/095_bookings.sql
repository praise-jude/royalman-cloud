-- Bookings with deposits (lib/bookings.js): a customer's booking page (royalmancloud.com/book/<slug>), their services,
-- and the bookings their clients make. A deposit is paid through the page's own payment link (kind 'booking', not
-- listed under Payment links), so it reaches the wallet and can be withdrawn exactly like payment-link money.

ALTER TABLE payment_links ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'link';

CREATE TABLE booking_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,  -- one page per account
  slug text NOT NULL UNIQUE,
  link_id uuid REFERENCES payment_links(id) ON DELETE SET NULL,                  -- where deposits are paid
  business_name text NOT NULL,
  about text,
  address text,
  phone text,                                    -- shown to clients ("call or WhatsApp us")
  hours jsonb NOT NULL,                          -- {"0": null, "1": ["09:00", "18:00"], …} — 0 = Sunday, Lagos time
  step_min int NOT NULL DEFAULT 30 CHECK (step_min IN (15, 30, 60)),
  capacity int NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 20),   -- clients at the same time (chairs, staff)
  notice_hours int NOT NULL DEFAULT 2 CHECK (notice_hours BETWEEN 0 AND 168),
  days_ahead int NOT NULL DEFAULT 30 CHECK (days_ahead BETWEEN 1 AND 90),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE booking_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid NOT NULL REFERENCES booking_pages(id) ON DELETE CASCADE,
  name text NOT NULL,
  duration_min int NOT NULL CHECK (duration_min BETWEEN 10 AND 600),
  price_kobo bigint CHECK (price_kobo IS NULL OR price_kobo >= 0),     -- shown only; paid at the business
  deposit_kobo bigint NOT NULL DEFAULT 0 CHECK (deposit_kobo >= 0),    -- paid online to book; 0 = no deposit
  active boolean NOT NULL DEFAULT true,
  position int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX booking_services_page ON booking_services (page_id, position);

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid NOT NULL REFERENCES booking_pages(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,  -- the business
  service_id uuid REFERENCES booking_services(id) ON DELETE SET NULL,
  service_name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  client_name text NOT NULL,
  client_phone text,
  client_email text,
  note text,
  deposit_kobo bigint NOT NULL DEFAULT 0,
  payment_reference text UNIQUE,
  code text NOT NULL UNIQUE,                     -- the client's booking number, also their link to its status
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'cancelled', 'expired', 'completed', 'no_show')),
  source text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'manual')),
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_page_time ON bookings (page_id, starts_at) WHERE status IN ('pending', 'confirmed');
CREATE INDEX bookings_customer ON bookings (customer_id, starts_at DESC);
CREATE INDEX bookings_pending ON bookings (created_at) WHERE status = 'pending';
