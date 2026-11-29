-- Manage everything from WhatsApp (lib/whatsapp.js). A customer links their WhatsApp by sending "LINK <code>" to our
-- number; wa_id is then their WhatsApp number (digits). last_inbound_at opens Meta's 24-hour free-reply window.
CREATE TABLE customer_whatsapp (
  customer_id uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  wa_id text UNIQUE,
  link_code text UNIQUE,
  link_expires_at timestamptz,
  linked_at timestamptz,
  last_inbound_at timestamptz,
  alerts boolean NOT NULL DEFAULT true
);
-- When an alert also went to WhatsApp (once).
ALTER TABLE notifications ADD COLUMN whatsapp_at timestamptz;
