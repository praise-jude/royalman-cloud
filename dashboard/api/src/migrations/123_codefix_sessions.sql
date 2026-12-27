-- CodeFix sessions, like Claude Code's usage windows: a customer's window opens with their first message and lasts
-- a few hours (4 by default); inside it they may use CodeFix for a set number of active minutes (35 by default).
-- When the minutes are used up CodeFix stops until the window ends. NULL = no window open yet.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS codefix_window_start timestamptz;
CREATE INDEX IF NOT EXISTS codefix_uses_customer_time ON codefix_uses (customer_id, created_at);
