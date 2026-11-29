-- Global CDN per hosting website (lib/cdn.js): Cloudflare keeps the site's pages at its edge for cdn_ttl seconds,
-- cleared after every deploy and from the panel's "Clear cache" button.
ALTER TABLE hosting_sites ADD COLUMN cdn boolean NOT NULL DEFAULT false;
ALTER TABLE hosting_sites ADD COLUMN cdn_ttl integer NOT NULL DEFAULT 3600 CHECK (cdn_ttl IN (60, 600, 3600, 86400));
ALTER TABLE hosting_sites ADD COLUMN cdn_purged_at timestamptz;
