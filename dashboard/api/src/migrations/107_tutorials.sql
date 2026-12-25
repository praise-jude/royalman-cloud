-- Tutorials on the blog: step-by-step guides to each Royalman Cloud service, written by the team in
-- src/content/tutorials.js and published from there (lib/tutorials.js). Everything else stays a "guide".
ALTER TABLE seo_articles ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'guide';
ALTER TABLE seo_articles ADD COLUMN IF NOT EXISTS service text;
ALTER TABLE seo_articles ADD COLUMN IF NOT EXISTS position int NOT NULL DEFAULT 0;
