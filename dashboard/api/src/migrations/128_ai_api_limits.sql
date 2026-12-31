-- AI API spending limits a developer sets for their own account (lib/ai-api.js): a day and a month, in kobo, live keys
-- only. Empty = no limit of their own (the platform's per-account daily limit always applies). The owner's limit for all
-- accounts together lives in settings.ai_api.platform_daily_kobo.
CREATE TABLE api_ai_limits (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  daily_kobo bigint CHECK (daily_kobo IS NULL OR daily_kobo >= 10000),
  monthly_kobo bigint CHECK (monthly_kobo IS NULL OR monthly_kobo >= 10000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
