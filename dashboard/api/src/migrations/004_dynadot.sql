-- Dynadot as a domain registrar (src/lib/dynadot.js).
ALTER TABLE domain_providers DROP CONSTRAINT domain_providers_kind_check;
ALTER TABLE domain_providers ADD CONSTRAINT domain_providers_kind_check CHECK (kind IN ('resellerclub', 'dynadot', 'simulator'));
