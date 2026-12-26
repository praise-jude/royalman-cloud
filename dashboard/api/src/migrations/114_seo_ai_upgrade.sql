-- SEO, AEO/GEO and AI Doctor upgrade. Additive only.
-- Google rankings for websites on an AI Visibility / Monthly SEO plan (lib/ai-visibility.js, Serper.dev, Google Nigeria).
CREATE TABLE IF NOT EXISTS rank_keywords (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES ai_sites(id) ON DELETE CASCADE,
  keyword text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS rank_keywords_site_keyword ON rank_keywords (site_id, lower(keyword));
CREATE TABLE IF NOT EXISTS rank_positions (
  keyword_id uuid NOT NULL REFERENCES rank_keywords(id) ON DELETE CASCADE,
  week date NOT NULL,
  position int,
  url text,
  top jsonb NOT NULL DEFAULT '[]',
  error text,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (keyword_id, week)
);
ALTER TABLE ai_sites ADD COLUMN IF NOT EXISTS ranked_at timestamptz;
-- AI fixes: steps to let AI search tools past a firewall.
ALTER TABLE ai_fixes DROP CONSTRAINT IF EXISTS ai_fixes_kind_check;
ALTER TABLE ai_fixes ADD CONSTRAINT ai_fixes_kind_check CHECK (kind IN ('llms', 'schema', 'faq', 'robots', 'firewall'));
-- The tracker asks ChatGPT and Claude too.
ALTER TABLE ai_checks DROP CONSTRAINT IF EXISTS ai_checks_engine_check;
ALTER TABLE ai_checks ADD CONSTRAINT ai_checks_engine_check CHECK (engine IN ('perplexity', 'gemini', 'chatgpt', 'claude'));
-- Website Doctor: outside scripts the owner accepted (new ones are asked about) and the weekly health email per website.
ALTER TABLE doctor_sites ADD COLUMN IF NOT EXISTS known_scripts jsonb;
ALTER TABLE doctor_sites ADD COLUMN IF NOT EXISTS weekly boolean NOT NULL DEFAULT true;
