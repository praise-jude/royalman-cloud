-- CodeFix usability tests with real people: the owner writes tasks for their website or app (and, if they like, a
-- 5-second test on a screenshot), shares a link, and testers try each task, say if they managed, how easy it was and
-- what got in the way. CodeFix's AI then sums up what the testers found.
CREATE TABLE IF NOT EXISTS codefix_studies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]{8,16}$'),
  title text NOT NULL CHECK (length(title) BETWEEN 2 AND 120),
  site_url text CHECK (site_url IS NULL OR length(site_url) <= 500),
  intro text CHECK (intro IS NULL OR length(intro) <= 1000),
  tasks jsonb NOT NULL DEFAULT '[]',
  -- The 5-second test: a screenshot (JPEG or PNG, base64) shown for 5 seconds, then one question about it.
  picture_type text CHECK (picture_type IS NULL OR picture_type IN ('image/jpeg', 'image/png', 'image/webp')),
  picture text,
  picture_question text CHECK (picture_question IS NULL OR length(picture_question) <= 300),
  open boolean NOT NULL DEFAULT true,
  summary jsonb,
  summary_answers integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codefix_studies_customer ON codefix_studies (customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS codefix_study_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id uuid NOT NULL REFERENCES codefix_studies(id) ON DELETE CASCADE,
  tester text CHECK (tester IS NULL OR length(tester) <= 60),
  device text CHECK (device IS NULL OR device IN ('phone', 'tablet', 'computer')),
  five text CHECK (five IS NULL OR length(five) <= 500),
  tasks jsonb NOT NULL DEFAULT '[]',
  overall smallint CHECK (overall IS NULL OR overall BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR length(comment) <= 1500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codefix_study_answers_study ON codefix_study_answers (study_id, created_at DESC);
