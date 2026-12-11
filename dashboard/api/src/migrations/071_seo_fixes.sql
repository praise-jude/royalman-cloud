-- The AI fix writer's latest suggestions for each website.
CREATE TABLE seo_fixes (
  domain text PRIMARY KEY,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
