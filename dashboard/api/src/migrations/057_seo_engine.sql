-- SEO engine (lib/seo-engine.js): search phrases people type, the helpful articles the AI writes for them (shown on
-- royalmancloud.com/blog), and the notices sent to search engines when a page is new or changed.
CREATE TABLE seo_keywords (
  id         bigserial PRIMARY KEY,
  keyword    text NOT NULL,
  page       text,                                  -- the service page it leads to, e.g. /domains
  source     text NOT NULL DEFAULT 'owner' CHECK (source IN ('owner', 'ai', 'starter')),
  status     text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'written', 'skipped')),
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz
);
CREATE UNIQUE INDEX seo_keywords_kw ON seo_keywords (lower(keyword));

CREATE TABLE seo_articles (
  id           bigserial PRIMARY KEY,
  slug         text NOT NULL UNIQUE,
  keyword      text,
  title        text NOT NULL,
  description  text NOT NULL,
  body         text NOT NULL,                       -- simple markdown: ## headings, paragraphs, - lists, **bold**, [links](/page)
  faq          jsonb NOT NULL DEFAULT '[]',         -- [{q, a}]
  page         text,                                -- the service page the article sends readers to
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'hidden')),
  note         text,                                -- why it was kept as a draft (e.g. a price that isn't on the price list)
  written_by   text NOT NULL DEFAULT 'ai',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX seo_articles_live ON seo_articles (published_at DESC) WHERE status = 'published';

CREATE TABLE seo_pings (
  id     bigserial PRIMARY KEY,
  urls   int NOT NULL,
  engine text NOT NULL,
  ok     boolean NOT NULL,
  detail text,
  at     timestamptz NOT NULL DEFAULT now()
);
