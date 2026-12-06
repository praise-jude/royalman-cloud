-- Title doctor (lib/seo-data.js): when a guide is shown on Google's first page but rarely clicked, the AI rewrites
-- its title and description (at most once a month per guide).
ALTER TABLE seo_articles ADD COLUMN title_tuned_at timestamptz;
ALTER TABLE seo_articles ADD COLUMN old_title text;
