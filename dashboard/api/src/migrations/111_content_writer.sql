-- AI content writer (portal/content-writer.js): a customer describes what they need (blog post, product description,
-- social post…) with tone, length, audience, industry, language and keywords; the AI writes a DRAFT. Nothing is ever
-- published anywhere: the customer edits, approves and copies it themselves. A monthly limit per account keeps the AI
-- cost in check (settings 'content_writer'). Additive only.
CREATE TABLE IF NOT EXISTS content_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL,
  brief jsonb NOT NULL DEFAULT '{}',
  title text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);
CREATE INDEX IF NOT EXISTS content_drafts_customer ON content_drafts (customer_id, created_at DESC);
INSERT INTO settings (key, value) VALUES ('content_writer', '{"on_sale": false, "monthly": 10}') ON CONFLICT (key) DO NOTHING;
