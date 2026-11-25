-- Sales funnel (routes/analytics.js): which steps each anonymous visitor reached that day (product page, cart,
-- register, Royal-VPN page, app download). Same daily-hashed visitor id as before, so still nothing personal.
ALTER TABLE site_visitors ADD COLUMN steps text[] NOT NULL DEFAULT '{}';

-- The Royal-VPN Android app is downloaded from our website; the page and the app's update banner read this.
INSERT INTO settings (key, value) VALUES ('royal_vpn_release', '{}') ON CONFLICT (key) DO NOTHING;
