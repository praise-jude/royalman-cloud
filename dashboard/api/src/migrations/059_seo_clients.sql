-- Paid SEO for clients (lib/seo-clients.js): two packages (switched off until the owner sets the prices and turns
-- them on), monthly billing for services, and the client websites the SEO engine looks after.
ALTER TABLE service_packages DROP CONSTRAINT IF EXISTS service_packages_billing_check;
ALTER TABLE service_packages ADD CONSTRAINT service_packages_billing_check CHECK (billing IN ('once', 'monthly', 'yearly'));

INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('seo-setup', 'SEO setup', 'Get your website found on Google and in ChatGPT',
 'We check your whole website the way Google does, fix what stops it showing up, set up Google Search Console and your Google Business Profile, and send your pages to Bing (which ChatGPT search uses).',
 ARRAY['Full website check and score out of 100', 'Titles, descriptions and headings fixed', 'Google Search Console and sitemap set up', 'Google Business Profile (Maps) set up', 'Pages sent to Bing and ChatGPT search', 'Before-and-after report'],
 6000000, 'once', true, 7, false, 60, 'service'),
('seo-monthly', 'Monthly SEO', 'Keep climbing on Google, every month',
 'Every month we check your website daily, fix new problems, write helpful articles about your business for your approval, send new pages to search engines and email you a report.',
 ARRAY['Daily website check with alerts', '2 articles a month written about your business', 'New pages sent to Bing and ChatGPT search', 'Monthly report by email', 'Cancel any time'],
 3000000, 'monthly', true, 3, false, 61, 'service')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE seo_clients (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id    uuid REFERENCES customers(id) ON DELETE SET NULL,
  request_id     uuid REFERENCES service_requests(id) ON DELETE SET NULL,
  name           text NOT NULL,
  url            text NOT NULL,                       -- https://their-site.com.ng
  facts          text NOT NULL DEFAULT '',            -- what the business does, where, prices — the only facts articles may use
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  plan           text NOT NULL DEFAULT 'monthly' CHECK (plan IN ('setup', 'monthly')),  -- setup only: checks for 45 days, no articles or reports
  auto_paused    boolean NOT NULL DEFAULT false,      -- paused by itself (plan ran out), so renewing switches it back on
  reports        boolean NOT NULL DEFAULT true,       -- monthly report email to the customer
  score          int,                                 -- latest scan score
  first_score    int,                                 -- score when we started (for the "before" in reports)
  last_check     jsonb,                               -- latest page check + scan summary
  last_check_at  timestamptz,
  last_ping_at   timestamptz,
  last_report_at timestamptz,
  last_alert_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX seo_clients_url ON seo_clients (lower(url));

-- Articles written for a client's website: kept apart from our own blog, never shown on royalmancloud.com.
ALTER TABLE seo_articles ADD COLUMN client_id uuid REFERENCES seo_clients(id) ON DELETE CASCADE;
