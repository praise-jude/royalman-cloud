-- Threads joins the social autopilot (lib/marketing.js). Its key lasts 60 days and is renewed by itself.
ALTER TABLE marketing_posts DROP CONSTRAINT marketing_posts_platform_check;
ALTER TABLE marketing_posts ADD CONSTRAINT marketing_posts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram', 'threads', 'whatsapp', 'tiktok'));
ALTER TABLE marketing_accounts DROP CONSTRAINT marketing_accounts_platform_check;
ALTER TABLE marketing_accounts ADD CONSTRAINT marketing_accounts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram', 'threads'));
