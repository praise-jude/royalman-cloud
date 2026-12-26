-- Royalman CodeFix (lib/codefix.js): AI code repair on the website, in VS Code and on GitHub.
-- Plans: Free (a few fixes a day, more with hosting), Student ₦2,000/month and Pro ₦7,500/month; yearly = 10 months.
-- The whole product opens when the owner switches settings.codefix.on_sale on (Admin → API services).
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, on_sale, sort) VALUES
  ('codefix_student', 'CodeFix Student', '40 code repairs a day with step-by-step lessons, up to 10 files at a time, in the browser, VS Code and GitHub.',
   200000, 2000000, '{"daily": 40, "chars": 40000, "files": 10}', true, 40),
  ('codefix_pro', 'CodeFix Pro', '150 code repairs a day, whole folders up to 20 files, VS Code and GitHub pull requests, and the strongest AI as soon as it is switched on.',
   750000, 7500000, '{"daily": 150, "chars": 120000, "files": 20}', true, 41)
ON CONFLICT (id) DO NOTHING;

-- One conversation: the customer's code and the AI's fixes, with follow-ups ("still not working").
CREATE TABLE IF NOT EXISTS codefix_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('fix', 'teach', 'site')),
  source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'vscode', 'github')),
  title text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]',
  github jsonb,                              -- { repo, branch, shas: { path: sha } } for a repository fix
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codefix_chats_customer ON codefix_chats (customer_id, updated_at DESC);

-- Each repair asked for (the daily allowance; deleting a chat doesn't give it back).
CREATE TABLE IF NOT EXISTS codefix_uses (
  id bigserial PRIMARY KEY,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codefix_uses_day ON codefix_uses (customer_id, created_at);

-- CodeFix keys for the VS Code extension: they can only ask for repairs (never spend money); stored as a hash.
CREATE TABLE IF NOT EXISTS codefix_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  last4 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- The customer's GitHub token (sealed), to read the files they pick and open pull requests with the fix.
CREATE TABLE IF NOT EXISTS codefix_github (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  token_sealed text NOT NULL,
  login text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
