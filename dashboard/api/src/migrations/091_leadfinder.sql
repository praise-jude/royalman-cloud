-- LeadFinder AI (lib/leadfinder.js): businesses that need digital work, found and checked by us, released to approved
-- developers every 72 hours. New tables only; nothing existing changes. Settings live in settings key 'leadfinder'.
--
-- What we keep about a business: only what it publishes on its OWN website (name, email, phone) and our own inspection.
-- Google Maps is used to find businesses; from it we keep only the place id (Google allows storing that), never its
-- name, phone or address, so a business with no website is shown as its category and area plus a Maps link.

-- Developers: a customer applies, the owner approves or suspends.
CREATE TABLE lf_developers (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended', 'rejected')),
  plan text NOT NULL DEFAULT 'beta',
  skills text[] NOT NULL DEFAULT '{}',          -- website, ecommerce, mobile_app, software, seo, hosting, maintenance
  about text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  portfolio text NOT NULL DEFAULT '',            -- a link to their work
  note text,                                     -- the owner's reason when rejecting or suspending
  applied_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by text
);
CREATE INDEX lf_developers_status ON lf_developers (status);

-- Release cycles: each batch released (every 72 hours by itself, or by hand).
CREATE TABLE lf_cycles (
  id serial PRIMARY KEY,
  released_at timestamptz NOT NULL DEFAULT now(),
  leads int NOT NULL DEFAULT 0,
  by text NOT NULL DEFAULT 'auto'
);

-- Leads.
CREATE TABLE lf_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('maps', 'admin', 'import')),
  place_id text UNIQUE,                          -- Google Maps place id (the only thing kept from Google)
  domain text UNIQUE,                            -- the business's own website, if it has one
  name text,                                     -- as its own website gives it (og:site_name / title)
  email text,                                    -- shown on its own website
  phone text,                                    -- shown on its own website
  industry text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT '',
  country text NOT NULL DEFAULT 'NG',
  search text NOT NULL DEFAULT '',               -- the search that found it (ours), e.g. "law firms in Abuja"
  status text NOT NULL DEFAULT 'checking' CHECK (status IN ('checking', 'review', 'approved', 'rejected', 'released', 'archived')),
  check_error text,
  findings jsonb NOT NULL DEFAULT '[]',          -- confirmed by our inspection: [{code, title, area, level}]
  opportunities jsonb NOT NULL DEFAULT '[]',     -- recommended services, derived from the findings
  site_score int,                                -- our website check score (0-100), if it has a website
  score int,                                     -- lead score (0-100)
  score_reasons jsonb NOT NULL DEFAULT '[]',     -- [{points, reason}]
  exclusive boolean NOT NULL DEFAULT true,
  cycle_id int REFERENCES lf_cycles(id),
  checked_at timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  released_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lf_leads_status ON lf_leads (status, score DESC);
CREATE INDEX lf_leads_released ON lf_leads (released_at DESC) WHERE status = 'released';

-- Claims: a developer reserves a released lead and records how it goes.
CREATE TABLE lf_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES lf_leads(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  cycle_id int REFERENCES lf_cycles(id),
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'contacted', 'responded', 'interested', 'proposal_sent', 'negotiating', 'won', 'lost', 'returned', 'expired')),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,               -- if still only 'claimed' by then, the lead goes back to the pool
  contacted_at timestamptz,
  contact_method text,
  client_response text,
  proposed_price bigint,                         -- kobo
  final_value bigint,                            -- kobo
  project text,
  notes text,
  next_follow_up date,
  reminded_on date,
  price bigint NOT NULL DEFAULT 0,               -- what the developer paid for this lead (kobo); the first is free
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, customer_id)                  -- a developer can claim a lead once, ever
);
CREATE INDEX lf_claims_customer ON lf_claims (customer_id, updated_at DESC);
CREATE INDEX lf_claims_lead ON lf_claims (lead_id);
CREATE INDEX lf_claims_expiring ON lf_claims (expires_at) WHERE status = 'claimed';

-- Developers' reports of a wrong lead (closed business, wrong details, not a real business).
CREATE TABLE lf_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES lf_leads(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reason text NOT NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, customer_id)
);

-- Searches the engine runs by itself (e.g. "law firms in Abuja"), one at a time, the oldest first.
CREATE TABLE lf_searches (
  id serial PRIMARY KEY,
  industry text NOT NULL,
  city text NOT NULL,
  state text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  last_run_at timestamptz,
  last_found int,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (industry, city)
);
