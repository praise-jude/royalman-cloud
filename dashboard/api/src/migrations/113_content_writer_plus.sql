-- AI content writer, more features (portal/content-writer.js). Additive only.
-- Business voice profile: saved once, used for every draft (fields left empty in a brief come from here).
CREATE TABLE IF NOT EXISTS writer_profiles (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  profile jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Extras with a draft: { versions: [{title, body}], seo: {metaTitle, metaDescription, slug, faqs}, picture: {idea, alt}, previous: {title, body} }
ALTER TABLE content_drafts ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}';
-- Month content plans: a goal turned into a calendar of post ideas; each idea becomes a draft with one click.
CREATE TABLE IF NOT EXISTS content_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  goal text NOT NULL,
  month text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_plans_customer ON content_plans (customer_id, created_at DESC);
-- What the month's limits count: a draft, a plan or a rewrite. Deleting a draft no longer gives it back.
CREATE TABLE IF NOT EXISTS content_writer_uses (
  id bigserial PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('draft', 'plan', 'rewrite')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_writer_uses_customer ON content_writer_uses (customer_id, created_at DESC);
INSERT INTO content_writer_uses (customer_id, kind, created_at)
  SELECT customer_id, 'draft', created_at FROM content_drafts
  WHERE created_at >= now() - interval '40 days' AND NOT EXISTS (SELECT 1 FROM content_writer_uses);
UPDATE settings SET value = jsonb_build_object('rewrites', 30) || value WHERE key = 'content_writer';
