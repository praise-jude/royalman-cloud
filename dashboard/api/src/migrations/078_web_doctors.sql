-- Support Centre: WebGuard (security) and the Website Speed Booster join the Email and API doctors.
ALTER TABLE doctor_checks DROP CONSTRAINT IF EXISTS doctor_checks_kind_check;
ALTER TABLE doctor_checks ADD CONSTRAINT doctor_checks_kind_check CHECK (kind IN ('email', 'api', 'security', 'speed'));

-- The paid fixes, off until switched on in Admin → Support centre. Prices are the owner's to change in Client services.
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort) VALUES
 ('webguard-fix', 'WebGuard: secure my website', 'Holes closed, hacked pages cleaned',
  'We fix the problems WebGuard found: encryption, browser protection settings, exposed information and signs of a break-in.',
  ARRAY['HTTPS and certificate set up correctly', 'Security settings added', 'Malicious code and spam links removed', 'A short report of what we changed'], 2500000, 'once', true, 3, false, 42),
 ('speed-booster-fix', 'Speed Booster: make my website fast', 'A website that opens quickly on phones',
  'We fix what slows your website down: heavy pictures, scripts that block the page, missing caching and compression.',
  ARRAY['Pictures resized and converted', 'Caching and compression switched on', 'Blocking scripts fixed', 'Before and after speed score'], 2000000, 'once', true, 3, false, 43)
ON CONFLICT (id) DO NOTHING;
