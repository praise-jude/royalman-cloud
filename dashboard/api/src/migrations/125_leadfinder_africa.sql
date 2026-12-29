-- LeadFinder for Nigeria and the rest of Africa, with monthly plans and autopilot outreach (lib/leadfinder-autopilot.js).
-- Only new columns and tables; Nigeria stays the default country, so every existing row keeps working as before.

-- Countries: saved searches and developers carry one (lf_leads already has a country column).
ALTER TABLE lf_searches ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'NG';
ALTER TABLE lf_searches DROP CONSTRAINT IF EXISTS lf_searches_industry_city_key;
CREATE UNIQUE INDEX IF NOT EXISTS lf_searches_industry_city_country ON lf_searches (industry, city, country);
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'NG';

-- Monthly plans (free, starter, growth, pro — prices and limits in settings 'leadfinder'.plans), paid from the wallet.
-- paid plan runs until; NULL = free
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS plan_until timestamptz;
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS plan_renew boolean NOT NULL DEFAULT true;

-- Autopilot: once switched on, matching leads are claimed and emailed (with follow-ups) by themselves.
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS autopilot boolean NOT NULL DEFAULT false;
-- plain-English search, e.g. "law firms in Lagos without SSL"
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS autopilot_query text NOT NULL DEFAULT '';
-- first emails a day at most
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS autopilot_daily int NOT NULL DEFAULT 20;
-- where replies go (Reply-To)
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS reply_email text NOT NULL DEFAULT '';
-- link to book a call, put in emails
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS booking_url text NOT NULL DEFAULT '';
-- name and business in the signature
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS sender_name text NOT NULL DEFAULT '';
-- HubSpot private app token (sealed)
ALTER TABLE lf_developers ADD COLUMN IF NOT EXISTS hubspot_sealed text;

-- Each email in a lead's sequence (first email, then follow-ups), written when the sequence starts.
CREATE TABLE IF NOT EXISTS lf_outreach (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  claim_id uuid NOT NULL REFERENCES lf_claims(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  step int NOT NULL,                               -- 0 = first email, 1.. = follow-ups
  to_email text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  send_after timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'cancelled')),
  sent_at timestamptz,
  error text,
  token uuid NOT NULL DEFAULT gen_random_uuid(),   -- opt-out link and "I'm interested" link
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (claim_id, step)
);
CREATE INDEX IF NOT EXISTS lf_outreach_due ON lf_outreach (send_after) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS lf_outreach_customer ON lf_outreach (customer_id, sent_at DESC);

-- Never email again: an address or a whole business domain that opted out, bounced or complained.
CREATE TABLE IF NOT EXISTS lf_suppress (
  target text PRIMARY KEY,                         -- lower-case email address or domain
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
