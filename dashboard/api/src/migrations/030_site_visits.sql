-- Website visitors (portal/visits.js): one row per anonymous visitor per day. The visitor id is a hash of the
-- day, IP and browser with a daily random salt — no IP address or name is stored, and it can't be linked across days.
CREATE TABLE site_visitors (
  day date NOT NULL,
  visitor text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  pages integer NOT NULL DEFAULT 0,
  country text,
  referrer text,
  landing text,
  customer_id uuid,
  PRIMARY KEY (day, visitor)
);
CREATE INDEX site_visitors_last_seen ON site_visitors (last_seen);

CREATE TABLE site_page_views (
  day date NOT NULL,
  path text NOT NULL,
  views integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path)
);
