-- Paid SSL certificates (DV, wildcard, OV, EV), sold as yearly done-for-you packages: the customer pays and gives
-- the business details; the team orders the certificate from the certificate authority's reseller and delivers it.
-- Off sale until the owner has a supplier account and switches them on in Admin → Client services.
ALTER TABLE service_packages ADD COLUMN category text NOT NULL DEFAULT 'service' CHECK (category IN ('service', 'ssl'));

INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('ssl-dv', 'Standard SSL (DV)', 'A trusted padlock for one website',
 'A paid domain-validated certificate from a global certificate authority, for sites hosted anywhere — including servers and apps where free certificates are hard to use.',
 ARRAY['Covers yourdomain.com and www.yourdomain.com', 'Issued in minutes to a few hours', 'Trusted by every browser and phone', 'Warranty from the certificate authority', 'Help installing it on your server'],
 1500000, 'yearly', true, 1, false, 60, 'ssl'),
('ssl-wildcard', 'Wildcard SSL (DV)', 'One certificate for every subdomain',
 'Secures yourdomain.com and all its subdomains (shop., app., mail. …) with a single certificate.',
 ARRAY['Covers *.yourdomain.com and yourdomain.com', 'Unlimited subdomains', 'Issued within a day', 'Trusted by every browser and phone', 'Help installing it on your server'],
 9500000, 'yearly', true, 1, false, 61, 'ssl'),
('ssl-ov', 'Business SSL (OV)', 'Shows your verified company name',
 'An organisation-validated certificate: the certificate authority checks your business registration, and your company name appears in the certificate details. Often required by banks, payment partners and government portals.',
 ARRAY['Your company name in the certificate', 'Business checked by the certificate authority (CAC documents)', 'Covers yourdomain.com and www', 'Higher warranty', 'We handle the paperwork with the authority'],
 7500000, 'yearly', true, 5, false, 62, 'ssl'),
('ssl-ev', 'Extended Validation SSL (EV)', 'The highest level of trust',
 'The strictest business check available, for banks, fintechs, payment pages and large brands. Your verified company name is shown in the certificate.',
 ARRAY['Strictest business verification', 'Verified company name in the certificate', 'Highest warranty', 'Covers yourdomain.com and www', 'We guide you through the verification call'],
 18000000, 'yearly', true, 7, false, 63, 'ssl')
ON CONFLICT (id) DO NOTHING;
