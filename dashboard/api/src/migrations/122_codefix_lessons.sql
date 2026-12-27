-- CodeFix learns from fixes that worked. When a customer presses "It worked", the problem and what fixed it are
-- written up as a short lesson in general words (never their code, names, paths, emails, phone numbers or keys) and
-- given to CodeFix as a hint when someone else meets the same problem. Each customer can switch sharing off
-- (customers.codefix_share); their lessons are then deleted. customer_id is kept only for that and is never shown.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS codefix_share boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS codefix_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES customers(id) ON DELETE CASCADE,
  language text CHECK (language IS NULL OR length(language) <= 40),
  problem text NOT NULL CHECK (length(problem) BETWEEN 10 AND 300),
  fix text NOT NULL CHECK (length(fix) BETWEEN 10 AND 500),
  worked integer NOT NULL DEFAULT 1,
  hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The same problem written the same way counts as one lesson that worked again.
CREATE UNIQUE INDEX IF NOT EXISTS codefix_lessons_problem ON codefix_lessons (lower(problem));
CREATE INDEX IF NOT EXISTS codefix_lessons_customer ON codefix_lessons (customer_id);
CREATE INDEX IF NOT EXISTS codefix_lessons_search ON codefix_lessons USING gin (to_tsvector('simple', problem || ' ' || fix));
