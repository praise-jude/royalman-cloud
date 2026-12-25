-- AI usage and cost (lib/ai-usage.js): every AI call adds its tokens to one row per day, feature (support chat,
-- shop chatbot, Website Doctor, SEO engine, LeadFinder, content writer) and model. Cost in US dollars at the list price
-- for the model when the call was made (Groq's free plan costs 0). Admin → AI usage. Additive only.
CREATE TABLE IF NOT EXISTS ai_usage (
  day date NOT NULL,
  feature text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  calls integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost_usd numeric(12,6),
  PRIMARY KEY (day, feature, provider, model)
);
