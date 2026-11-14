-- Site Builder visitor counts: page views per site per day (bots left out), written by runtime/site-host.js.
CREATE TABLE site_visits (
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  day date NOT NULL,
  views integer NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, day)
);
