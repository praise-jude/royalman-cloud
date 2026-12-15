-- Telegram channels join the platforms the cards are posted to.
ALTER TABLE marketing_posts DROP CONSTRAINT IF EXISTS marketing_posts_platform_check;
ALTER TABLE marketing_posts ADD CONSTRAINT marketing_posts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram', 'whatsapp', 'tiktok'));
ALTER TABLE marketing_accounts DROP CONSTRAINT IF EXISTS marketing_accounts_platform_check;
ALTER TABLE marketing_accounts ADD CONSTRAINT marketing_accounts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram'));
