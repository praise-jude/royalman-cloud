-- Royalman AI API videos (lib/ai-video.js): made by Vidora's Director on the same server, paid from the naira wallet
-- per second. Unfilmed scenes are refunded when Vidora reports the result. cost = kobo charged after refunds.
CREATE TABLE api_ai_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live', 'test')),
  idem_key text,
  prompt text NOT NULL,
  seconds integer NOT NULL,
  ratio text NOT NULL,
  resolution text NOT NULL,
  language text NOT NULL DEFAULT 'en',
  voice boolean NOT NULL DEFAULT true,
  cost bigint NOT NULL DEFAULT 0,
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'done', 'partial', 'failed', 'rejected')),
  progress integer NOT NULL DEFAULT 0,
  title text,
  scenes integer,
  scenes_done integer,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX api_ai_videos_idem ON api_ai_videos (customer_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX api_ai_videos_recent ON api_ai_videos (customer_id, created_at DESC);
CREATE INDEX api_ai_videos_working ON api_ai_videos (created_at) WHERE status = 'working';
