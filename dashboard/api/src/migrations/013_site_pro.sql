-- Website Pro for Site Builder sites (lib/sites.js): paid monthly or yearly through the normal cart → invoice →
-- Korapay flow. A paid 'site_pro' order item extends pro_until; the site is Pro while pro_until is in the future.
-- Reminders before it ends and a note when it has ended come from lib/site-pro.js.
ALTER TABLE sites ADD COLUMN pro_until timestamptz;

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro'));
