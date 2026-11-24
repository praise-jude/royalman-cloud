-- CAC registration, done for the customer by the team (like the other done-for-you services): the customer pays,
-- sends the proposed names and owner details on WhatsApp, the team files with the Corporate Affairs Commission and
-- delivers the certificate. CAC's own filing fee is included in the price. Off until the owner switches them on.
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('cac-business-name', 'CAC Business Name registration', 'Register your business name with CAC',
 'We search and reserve your business name and register it with the Corporate Affairs Commission. You receive your CAC certificate and status report by email — no queues, no travel.',
 ARRAY['Name availability search and reservation', 'Registration with CAC (government fee included)', 'CAC certificate and status report (BN number)', 'Done online — we guide you on WhatsApp', 'Ready to open a business bank account'],
 3500000, 'once', false, 7, false, 70, 'service'),
('cac-limited-company', 'CAC Limited Company (Ltd) registration', 'Incorporate your company with CAC',
 'Incorporation of a private limited company (Ltd) with the Corporate Affairs Commission, with up to two directors and a standard share capital.',
 ARRAY['Name search and reservation', 'Incorporation with CAC (government fees and stamp duty for ₦1m share capital included)', 'Certificate of incorporation, status report and memorandum & articles', 'Up to two directors and shareholders', 'Guidance on TIN and bank account opening'],
 12000000, 'once', false, 14, false, 71, 'service')
ON CONFLICT (id) DO NOTHING;
