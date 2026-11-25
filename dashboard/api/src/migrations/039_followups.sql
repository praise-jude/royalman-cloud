-- WhatsApp follow-up list (routes/followups-admin.js): remembers who staff already contacted, so they drop off
-- the list for 7 days.
CREATE TABLE followups (
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('unpaid', 'no_order')),
  contacted_at timestamptz NOT NULL DEFAULT now(),
  contacted_by text,
  PRIMARY KEY (customer_id, kind)
);
