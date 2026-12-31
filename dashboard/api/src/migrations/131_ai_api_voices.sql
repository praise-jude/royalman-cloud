-- Royalman AI API voices (lib/ai-voice.js): text read aloud by Gemini's voice models, paid from the naira wallet per
-- 1,000 characters. The audio is sent straight back and not kept; this is the record of what was made and charged.
-- cost = kobo charged (0 when it couldn't be made and was refunded).
CREATE TABLE api_ai_voices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live', 'test')),
  via text NOT NULL DEFAULT 'api' CHECK (via IN ('api', 'account')),
  voice text NOT NULL,
  language text NOT NULL DEFAULT 'en',
  accent text NOT NULL DEFAULT 'nigerian',
  chars integer NOT NULL,
  seconds numeric(8,1),
  cost bigint NOT NULL DEFAULT 0,
  model text,
  status text NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'done', 'failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_ai_voices_recent ON api_ai_voices (customer_id, created_at DESC);
CREATE INDEX api_ai_voices_day ON api_ai_voices (created_at) WHERE mode = 'live';
