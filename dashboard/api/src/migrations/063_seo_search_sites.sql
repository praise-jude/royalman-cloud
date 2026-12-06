-- Search data for each of the owner's websites (royalmancloud.com and the others in the SEO engine), not just one.
ALTER TABLE seo_search ADD COLUMN site text NOT NULL DEFAULT '';
ALTER TABLE seo_search DROP CONSTRAINT seo_search_pkey;
ALTER TABLE seo_search ADD PRIMARY KEY (engine, site, query);
