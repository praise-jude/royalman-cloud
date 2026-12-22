-- AI Visibility (GEO & AEO), lib/ai-visibility.js: paid monthly plans, the websites they look after, the questions
-- buyers ask AI assistants, each week's answers, and the fixes (drafted, approved, applied).
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('ai-visibility', 'AI Visibility Starter', 'Get recommended by ChatGPT, Gemini and Perplexity',
 'Every week we ask AI assistants the questions your customers ask and show whether they mention your business. We find what stops AI from recommending you and fix it: automatically where we can, with your OK where it matters.',
 ARRAY['10 customer questions checked every week on Perplexity and Google Gemini', 'AI answers score (GEO & AEO) checked weekly', 'Automatic fixes: llms.txt, business details for AI (schema), letting AI tools read your website', 'See which competitors and websites AI quotes', 'Cancel any time'],
 1000000, 'monthly', true, 1, false, 62, 'service'),
('ai-visibility-business', 'AI Visibility Business', 'Be the business AI assistants recommend',
 'Everything in Starter for more questions, plus questions and answers written for your website, and a monthly report by email.',
 ARRAY['30 customer questions checked every week on Perplexity and Google Gemini', 'Everything in Starter', 'Questions and answers (FAQ) written for your website, added after your OK', 'Monthly report by email', 'Cancel any time'],
 2500000, 'monthly', true, 1, false, 63, 'service')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_sites (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id    uuid REFERENCES customers(id) ON DELETE SET NULL,
  request_id     uuid REFERENCES service_requests(id) ON DELETE SET NULL,
  url            text NOT NULL,
  name           text NOT NULL,
  aliases        text[] NOT NULL DEFAULT '{}',           -- other names people use for the business
  details        jsonb NOT NULL DEFAULT '{}',            -- what the owner told us: phone, address, about, hours, city
  plan           text NOT NULL DEFAULT 'starter' CHECK (plan IN ('starter', 'business', 'seo')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  auto_paused    boolean NOT NULL DEFAULT false,
  readiness      jsonb,                                  -- latest AI readiness result
  ai_score       int,
  first_ai_score int,
  checked_at     timestamptz,
  tracked_at     timestamptz,
  reported_at    timestamptz,
  drafting_at    timestamptz,                            -- a check is preparing fixes (only one at a time)
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_sites_url ON ai_sites (lower(url));
CREATE INDEX IF NOT EXISTS ai_sites_customer ON ai_sites (customer_id);

CREATE TABLE IF NOT EXISTS ai_questions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id    uuid NOT NULL REFERENCES ai_sites(id) ON DELETE CASCADE,
  question   text NOT NULL CHECK (length(question) BETWEEN 8 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_questions_one ON ai_questions (site_id, lower(question));

-- One answer per question, engine and week.
CREATE TABLE IF NOT EXISTS ai_checks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     uuid NOT NULL REFERENCES ai_sites(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES ai_questions(id) ON DELETE CASCADE,
  engine      text NOT NULL CHECK (engine IN ('perplexity', 'gemini')),
  week        date NOT NULL,
  mentioned   boolean NOT NULL DEFAULT false,            -- the answer names the business (or its website)
  cited       boolean NOT NULL DEFAULT false,            -- the business's website is one of the sources
  rank        int,                                       -- its place among the sources, when cited
  sources     jsonb NOT NULL DEFAULT '[]',               -- [{url, title}]
  competitors jsonb NOT NULL DEFAULT '[]',               -- other websites quoted
  excerpt     text,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, engine, week)
);
CREATE INDEX IF NOT EXISTS ai_checks_site ON ai_checks (site_id, week);

CREATE TABLE IF NOT EXISTS ai_fixes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id    uuid NOT NULL REFERENCES ai_sites(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('llms', 'schema', 'faq', 'robots')),
  content    text NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applying', 'applied', 'failed', 'manual', 'dismissed')),
  via        text CHECK (via IN ('wordpress', 'hosting', 'builder', 'manual')),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_fixes_site ON ai_fixes (site_id, kind);
-- One live fix of each kind per website (a dismissed or failed one doesn't count).
CREATE UNIQUE INDEX IF NOT EXISTS ai_fixes_one ON ai_fixes (site_id, kind) WHERE status NOT IN ('failed', 'dismissed');

-- The WordPress plugin reports what AI settings it has (llms.txt, schema, FAQ, AI tools allowed, own robots.txt file).
ALTER TABLE wp_sites ADD COLUMN IF NOT EXISTS ai jsonb;
