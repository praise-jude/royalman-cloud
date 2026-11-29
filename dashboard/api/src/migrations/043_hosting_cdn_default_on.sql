-- Owner, 2026-11-29: the global CDN is on for every customer's website by default (10 minutes; each customer can change
-- the time or turn it off for their own site). cdn_applied = the cache time nginx has now (NULL = off), so the worker
-- (lib/hosting.js) brings every site's server config in line by itself — existing sites and every new one.
ALTER TABLE hosting_sites ADD COLUMN cdn_applied integer;
ALTER TABLE hosting_sites ALTER COLUMN cdn SET DEFAULT true;
ALTER TABLE hosting_sites ALTER COLUMN cdn_ttl SET DEFAULT 600;
UPDATE hosting_sites SET cdn = true, cdn_ttl = 600 WHERE NOT cdn;
