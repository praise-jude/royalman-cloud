-- CodeFix control centre (Admin → CodeFix): the owner can switch CodeFix off for one account (abuse), as well as
-- give extra tokens (codefix_bonus, migration 118) or make an account Unlimited (customers.unlimited).
ALTER TABLE customers ADD COLUMN IF NOT EXISTS codefix_blocked boolean NOT NULL DEFAULT false;
