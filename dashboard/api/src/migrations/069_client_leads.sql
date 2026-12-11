-- Admin → Find clients: businesses found on Google Maps that the owner can offer a website or SEO to.
CREATE TABLE client_leads (
  place_id text PRIMARY KEY,                 -- Google's id for the business
  name text NOT NULL,
  kind text,
  address text,
  phone text,
  email text,                                -- read from the business's own home page, if it shows one
  website text,
  domain text,                               -- null when they have no website of their own
  rating real,
  reviews int NOT NULL DEFAULT 0,
  maps_url text,
  search text NOT NULL DEFAULT '',
  scan_status text NOT NULL DEFAULT 'none',  -- none (no website) | waiting | done | failed
  scan_id uuid,
  score int,
  result jsonb,                              -- {counts, areas, down}
  contacted_at timestamptz,
  hidden boolean NOT NULL DEFAULT false,
  found_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_leads_found ON client_leads (found_at DESC);
