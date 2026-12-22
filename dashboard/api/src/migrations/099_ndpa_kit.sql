-- NDPA kit (lib/ndpa.js): a paid data protection starter kit. The customer answers a short questionnaire; the kit
-- writes the privacy policy, cookie notice, data request steps, breach plan, record of processing and staff checklist,
-- hosts the privacy policy and a cookie banner, works out the NDPC tier and adds the yearly deadlines to reminders.
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('ndpa-kit', 'NDPA data protection kit', 'Privacy policy, cookie banner and NDPC checklist',
 'Everything a small business needs to start following the Nigeria Data Protection Act 2023: answer a few questions and get your privacy policy, a cookie banner that asks before tracking, staff steps for data requests and breaches, your NDPC tier and fees, and reminders for every deadline. A starter kit, not legal advice; audit returns are filed through a licensed DPCO.',
 ARRAY['Privacy policy written for the NDPA, hosted for you', 'Cookie banner with Accept and Reject (one line on any website)', 'Do you need to register with the NDPC? Your tier, fees and deadlines', 'Data request steps, breach plan (72 hours), record of processing, staff checklist', 'Reminders before every NDPC deadline', 'Update your answers any time'],
 2500000, 'once', false, 1, false, 64, 'service')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ndpa_kits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id   uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  request_id    uuid UNIQUE REFERENCES service_requests(id) ON DELETE SET NULL,
  code          text NOT NULL UNIQUE,                 -- public: hosted privacy policy and cookie banner
  answers       jsonb NOT NULL DEFAULT '{}',
  completed_at  timestamptz,                          -- documents written at least once
  reminders_at  timestamptz,                          -- NDPC deadlines added to business reminders
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ndpa_kits_customer ON ndpa_kits (customer_id);
