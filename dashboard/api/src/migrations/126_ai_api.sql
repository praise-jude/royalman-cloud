-- Royalman AI API (lib/ai-api.js): images made with Runware models for developers, paid from the naira wallet.
-- Runware allows this under its standard terms (support reply, 30 Dec 2026): our Runware key stays private.
CREATE TABLE api_ai_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live', 'test')),
  idem_key text,
  model text NOT NULL,
  prompt text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  count integer NOT NULL,
  cost bigint NOT NULL DEFAULT 0,           -- kobo charged (after any refund)
  provider_cost numeric(12, 6),             -- USD Runware charged us
  status text NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'done', 'partial', 'failed', 'rejected')),
  images jsonb NOT NULL DEFAULT '[]',
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX api_ai_images_idem ON api_ai_images (customer_id, idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX api_ai_images_recent ON api_ai_images (customer_id, created_at DESC);
