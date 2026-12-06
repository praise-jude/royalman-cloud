-- SEO engine upgrade (lib/seo-data.js): which search engines and AI assistants read the website (from their visits),
-- what people really searched before seeing it (Google Search Console + Bing Webmaster), and phrases found there.
CREATE TABLE seo_crawls (
  day       date NOT NULL,
  bot       text NOT NULL,            -- e.g. Googlebot, Bingbot, GPTBot
  hits      int NOT NULL DEFAULT 0,
  last_path text,
  last_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, bot)
);

CREATE TABLE seo_search (
  engine      text NOT NULL CHECK (engine IN ('google', 'bing')),
  query       text NOT NULL,
  clicks      int NOT NULL DEFAULT 0,
  impressions int NOT NULL DEFAULT 0,
  position    numeric(6,2),           -- average position in results (1 = top)
  page        text,                   -- the page Google showed most for it (Google only)
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (engine, query)
);

ALTER TABLE seo_keywords DROP CONSTRAINT IF EXISTS seo_keywords_source_check;
ALTER TABLE seo_keywords ADD CONSTRAINT seo_keywords_source_check CHECK (source IN ('owner', 'ai', 'starter', 'search'));

-- Prices the owner saw and accepted when publishing or editing a guide by hand; the price guard leaves those alone.
ALTER TABLE seo_articles ADD COLUMN accepted_prices text[] NOT NULL DEFAULT '{}';
