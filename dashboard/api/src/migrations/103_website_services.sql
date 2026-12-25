-- Website services (lib/website-services.js): the accessibility fix, the in-depth audit and the competitor report
-- (run by themselves once paid), the monthly Website Care plan and off-site backups for websites hosted elsewhere.
-- Prices are the owner's to change in Admin → Client services. Added switched off like every new package, then
-- switched on where the owner already sells the website fixes (WebGuard and Speed Booster on).
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort) VALUES
 ('accessibility-fix', 'Accessibility fix: a website everyone can use', 'Usable by blind, low-vision and keyboard-only visitors',
  'We fix what the accessibility check found: picture descriptions, form labels, buttons and links without names, zoom that is switched off, missing page language and headings.',
  ARRAY['Picture descriptions written', 'Form fields and buttons named', 'Zoom and keyboard use working', 'Colour contrast checked by a person', 'Before and after report'], 1500000, 'once', true, 3, false, 44),
 ('website-audit', 'In-depth website audit', 'Every page checked, not just the home page',
  'Up to 30 pages of your website checked one by one (broken pages, slow pages, missing Google titles and descriptions, copied titles, thin pages, pictures without descriptions, accessibility), plus the full Website Report on Google, AI answers, data protection, security, speed and accessibility. Ready in your account within the hour.',
  ARRAY['Up to 30 pages checked', 'Full Website Report included', 'Every problem named, with the pages it is on', 'What to fix first', 'Ready within the hour'], 500000, 'once', true, 1, false, 45),
 ('competitor-report', 'Competitor report', 'See how your website compares with up to 3 competitors',
  'Your website and up to 3 competitors'' websites go through the same Website Report: Google, AI answers, data protection, security, speed and accessibility. You see where they beat you and what to fix to overtake them. Ready in your account within the hour.',
  ARRAY['Up to 3 competitors', 'Side-by-side scores in 6 areas', 'Where they beat you, and by how much', 'What to fix to overtake them', 'Ready within the hour'], 500000, 'once', true, 1, false, 46),
 ('website-care', 'Website Care: monthly maintenance', 'We look after your website every month',
  'For websites hosted anywhere. Every week we run the full Website Report and tell you at once if the score drops or a serious problem appears; we watch that it stays online; WordPress websites are backed up every week to our servers; our team fixes what comes up (up to 2 hours of work a month); and you get a short report each month.',
  ARRAY['Weekly health check of 6 areas', 'Alert when something breaks', 'Uptime monitoring', 'Weekly off-site backup (WordPress)', 'Up to 2 hours of fixes a month', 'Monthly report'], 1500000, 'monthly', true, 2, false, 47),
 ('offsite-backup', 'Off-site backups', 'Daily copies of your website, kept safe on our servers',
  'For websites hosted elsewhere. WordPress websites are copied every day (files and database) through our Royalman Care plugin and kept on our servers for 14 days, so a hack or a host closing down never costs you your website. Download any copy from your account; we restore it for you on request.',
  ARRAY['Daily copy of files and database', '14 days of copies kept', 'Stored away from your host', 'Download any copy', 'We restore it on request'], 500000, 'monthly', true, 2, false, 48)
ON CONFLICT (id) DO NOTHING;
UPDATE service_packages SET active = true WHERE id IN ('accessibility-fix', 'website-audit', 'competitor-report', 'website-care', 'offsite-backup')
  AND (SELECT count(*) FROM service_packages WHERE id IN ('webguard-fix', 'speed-booster-fix') AND active) = 2;

-- Reports made for a paid service: the in-depth audit, the competitor report and Website Care's weekly checks.
CREATE TABLE IF NOT EXISTS website_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('audit', 'competitor', 'care')),
  domain text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'failed')),
  score integer,
  result jsonb,
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS website_audits_customer ON website_audits (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS website_audits_request ON website_audits (request_id, created_at DESC);

-- Copies of WordPress websites made by the Royalman Care plugin and fetched to our server.
CREATE TABLE IF NOT EXISTS offsite_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES wp_sites(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  plugin_id text NOT NULL,
  domain text NOT NULL,
  status text NOT NULL DEFAULT 'fetching' CHECK (status IN ('fetching', 'done', 'failed')),
  size bigint,
  sha256 text,
  file text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, plugin_id)
);
CREATE INDEX IF NOT EXISTS offsite_backups_customer ON offsite_backups (customer_id, created_at DESC);
