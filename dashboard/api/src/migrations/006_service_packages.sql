-- Done-for-you services (business email setup, websites, Google listing, bundles, yearly care). The customer pays
-- through the normal order → invoice → Korapay flow; a paid service item becomes a service_request that the team
-- works through in the admin dashboard. Nothing here is automated — staff mark each request done.
CREATE TABLE service_packages (
  id text PRIMARY KEY,
  name text NOT NULL,
  tagline text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  features text[] NOT NULL DEFAULT '{}',
  price bigint NOT NULL,                       -- kobo
  billing text NOT NULL DEFAULT 'once' CHECK (billing IN ('once', 'yearly')),
  needs_domain boolean NOT NULL DEFAULT true,
  delivery_days integer NOT NULL DEFAULT 3,
  active boolean NOT NULL DEFAULT false,       -- shown on the site only after the owner switches it on
  sort integer NOT NULL DEFAULT 100
);

CREATE TABLE service_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  package_id text NOT NULL REFERENCES service_packages(id),
  order_item_id uuid UNIQUE REFERENCES order_items(id),
  domain_name text,
  details jsonb NOT NULL DEFAULT '{}',         -- business name, WhatsApp number, what the customer wants
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'waiting_customer', 'done', 'cancelled')),
  customer_note text,                          -- shown to the customer
  internal_note text,                          -- staff only
  renews_at timestamptz,                       -- yearly packages
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX service_requests_customer ON service_requests (customer_id, created_at DESC);
CREATE INDEX service_requests_open ON service_requests (status, created_at);

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service'));

-- Suggested starting prices; the owner reviews and switches each one on in Admin → Client services.
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, sort) VALUES
  ('business-email', 'Business email setup', 'info@yourbusiness.com, working on your phone',
   'We set up professional email on your domain and connect it to your phone and computer.',
   ARRAY['Up to 5 mailboxes (e.g. info@, sales@)', 'Works on phone, laptop and webmail', 'Spam and delivery records (SPF, DKIM, DMARC) done for you', 'Or: forward to your existing Gmail'],
   1000000, 'once', true, 2, 10),
  ('website-starter', 'One-page business website', 'A clean site customers can find and trust',
   'A fast, mobile-friendly one-page website with your services, prices, photos, location and a WhatsApp button.',
   ARRAY['Designed for phones first', 'WhatsApp chat button and click-to-call', 'Google Maps location', 'Free HTTPS', 'Hosting included (no monthly fee)', '2 rounds of changes'],
   3500000, 'once', true, 5, 20),
  ('google-business', 'Google Maps listing', 'Show up when people search near you',
   'We create or fix your Google Business Profile so you appear on Google Search and Maps with your hours, photos and phone number.',
   ARRAY['Profile created or claimed', 'Hours, photos, services and WhatsApp link', 'Help with the Google verification step', 'Tips to get your first reviews'],
   800000, 'once', false, 3, 30),
  ('online-starter', 'Get your business online', 'Website + email + Google Maps + WhatsApp link — everything in one',
   'The full package for a small business: a one-page website, business email, Google Maps listing and a WhatsApp link page, all on your domain.',
   ARRAY['Everything in the one-page website', 'Business email setup (up to 5 mailboxes)', 'Google Maps listing', 'WhatsApp link (wa.me) and QR code for your shop', 'Add a domain from our shop to the same order'],
   5500000, 'once', true, 7, 5),
  ('care-plan', 'Yearly care plan', 'We look after your domain, email and website',
   'For customers who want it handled: renew-on-time reminders, small website edits, email help and fixes when something breaks.',
   ARRAY['Up to 12 small website edits a year', 'Email and DNS help when you need it', 'Renewal reminders so nothing expires', 'Priority WhatsApp support'],
   2000000, 'yearly', true, 1, 40);
