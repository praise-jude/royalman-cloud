-- Digital Support Centre: the Email Doctor and the API Doctor run in seconds, so each check is stored once it is done.
-- A visitor sees the score and counts; the problems themselves open when the fix has been paid for (or with the owner's key).
CREATE TABLE doctor_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('email', 'api')),
  target text NOT NULL,
  score integer NOT NULL,
  result jsonb NOT NULL,
  ip_hash text,
  owner_key uuid NOT NULL DEFAULT gen_random_uuid(),
  name text,
  email text,
  phone text,
  lead_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX doctor_checks_target ON doctor_checks (kind, target, created_at DESC);
CREATE INDEX doctor_checks_ip ON doctor_checks (ip_hash, created_at DESC);

-- The paid fixes, off until switched on in Admin → Client services (like every package). Prices are the owner's to change there.
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort) VALUES
 ('email-doctor-fix', 'Email Doctor: fix my business email', 'Mail that arrives, signed and protected',
  'We fix the problems the Email Doctor found: sending and receiving records set up correctly so your mail reaches the inbox, not spam.',
  ARRAY['SPF, DKIM and DMARC set up correctly', 'Mail servers (MX) checked and corrected', 'Test emails to Gmail, Yahoo and Outlook', 'A short report of what we changed'], 1500000, 'once', true, 2, false, 40),
 ('api-doctor-fix', 'API Doctor: fix my API', 'A faster, safer, more reliable API',
  'We fix the problems the API Doctor found: errors, slow answers, missing security settings and broken data formats.',
  ARRAY['Server errors and broken answers fixed', 'Speed improvements (caching, compression)', 'HTTPS, headers and browser access (CORS) set correctly', 'A short report of what we changed'], 2000000, 'once', true, 4, false, 41)
ON CONFLICT (id) DO NOTHING;
