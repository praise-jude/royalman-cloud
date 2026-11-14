-- Website Pro: a site can also answer at the customer's own domain (lib/custom-domains.js, Cloudflare for SaaS).
-- pending = waiting for the customer's DNS record / the certificate; active = live; failed = Cloudflare refused it.
ALTER TABLE sites ADD COLUMN custom_domain text UNIQUE;
ALTER TABLE sites ADD COLUMN domain_status text CHECK (domain_status IN ('pending', 'active', 'failed'));
ALTER TABLE sites ADD COLUMN domain_cf_id text;
ALTER TABLE sites ADD COLUMN domain_error text;
ALTER TABLE sites ADD COLUMN domain_checked_at timestamptz;
