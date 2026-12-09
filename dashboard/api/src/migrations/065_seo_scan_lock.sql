-- Free SEO scan: what's wrong stays locked until the website's SEO is paid for. The owner opens the full report
-- with this key (the links in Admin → SEO engine carry it).
ALTER TABLE seo_scans ADD COLUMN owner_key uuid NOT NULL DEFAULT gen_random_uuid();
