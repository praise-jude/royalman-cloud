-- Discord joins the social autopilot (lib/marketing.js): a channel's webhook address, kept sealed, posts the card's
-- picture and write-up. Only the allowed-platform lists change; no rows are touched.
ALTER TABLE marketing_posts DROP CONSTRAINT marketing_posts_platform_check;
ALTER TABLE marketing_posts ADD CONSTRAINT marketing_posts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram', 'threads', 'discord', 'whatsapp', 'tiktok'));
ALTER TABLE marketing_accounts DROP CONSTRAINT marketing_accounts_platform_check;
ALTER TABLE marketing_accounts ADD CONSTRAINT marketing_accounts_platform_check CHECK (platform IN ('facebook', 'linkedin', 'x', 'telegram', 'threads', 'discord'));
