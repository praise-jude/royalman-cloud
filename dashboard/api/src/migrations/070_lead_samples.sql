-- Find clients: a sample website to show a business, and follow-ups until they reply.
ALTER TABLE client_leads ADD COLUMN sample_token text UNIQUE;
-- stage: new, contacted, replied, paid or no
ALTER TABLE client_leads ADD COLUMN stage text NOT NULL DEFAULT 'new';
ALTER TABLE client_leads ADD COLUMN last_contact_at timestamptz;
ALTER TABLE client_leads ADD COLUMN follow_ups int NOT NULL DEFAULT 0;
UPDATE client_leads SET stage = 'contacted', last_contact_at = contacted_at WHERE contacted_at IS NOT NULL;
