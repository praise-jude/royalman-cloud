-- Find clients: a tick for each way a business has been sent a message.
ALTER TABLE client_leads ADD COLUMN sent_whatsapp_at timestamptz;
ALTER TABLE client_leads ADD COLUMN sent_email_at timestamptz;
ALTER TABLE client_leads ADD COLUMN sent_text_at timestamptz;
-- Emails already sent are known from the outreach history.
UPDATE client_leads l SET sent_email_at = (SELECT max(o.sent_at) FROM outreach_emails o WHERE o.to_email = lower(l.email) OR (o.domain <> '' AND o.domain = lower(l.domain)));
