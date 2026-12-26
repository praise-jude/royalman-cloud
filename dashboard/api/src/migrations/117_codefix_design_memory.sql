-- CodeFix: Design mode, and a memory of each customer's project (framework, style, what they're building)
-- that CodeFix writes as it works and reads on the next repair. Customers see and delete notes on the CodeFix page.
ALTER TABLE codefix_chats DROP CONSTRAINT IF EXISTS codefix_chats_mode_check;
ALTER TABLE codefix_chats ADD CONSTRAINT codefix_chats_mode_check CHECK (mode IN ('fix', 'teach', 'site', 'design'));

CREATE TABLE IF NOT EXISTS codefix_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  note text NOT NULL CHECK (length(note) BETWEEN 3 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS codefix_memory_note ON codefix_memory (customer_id, lower(note));
CREATE INDEX IF NOT EXISTS codefix_memory_customer ON codefix_memory (customer_id, created_at DESC);
