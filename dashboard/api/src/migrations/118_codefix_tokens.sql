-- CodeFix token allowances, like Claude Code: every answer records the AI tokens it used (in and out), each plan has
-- a daily token allowance next to its repair count, and each account gets a one-time sign-up gift of extra tokens.
-- A request that only asks for files keeps its tokens but isn't counted as a repair (repair = false).
ALTER TABLE codefix_uses ADD COLUMN IF NOT EXISTS tokens integer NOT NULL DEFAULT 0;
ALTER TABLE codefix_uses ADD COLUMN IF NOT EXISTS repair boolean NOT NULL DEFAULT true;
-- What is left of the sign-up gift; NULL until it is given (on the first CodeFix visit).
ALTER TABLE customers ADD COLUMN IF NOT EXISTS codefix_bonus integer;

UPDATE dev_products SET limits = limits || '{"tokens": 500000}'::jsonb WHERE id = 'codefix_student' AND NOT (limits ? 'tokens');
UPDATE dev_products SET limits = limits || '{"tokens": 2000000, "strong": true}'::jsonb WHERE id = 'codefix_pro' AND NOT (limits ? 'tokens');
