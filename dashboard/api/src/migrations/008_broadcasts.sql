-- Email customers: one message to every signed-up customer (a service notice) or to those who accept news and offers.
-- Each recipient gets a notification row (shown under their bell); the admin service emails them at a safe daily pace.
ALTER TABLE customers ADD COLUMN email_news boolean NOT NULL DEFAULT true;
ALTER TABLE customers ADD COLUMN unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX customers_unsubscribe_token ON customers (unsubscribe_token);

CREATE TABLE broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  body text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('everyone', 'news')),
  created_by text NOT NULL,
  recipients integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done')),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

ALTER TABLE notifications ADD COLUMN broadcast_id uuid REFERENCES broadcasts(id);
CREATE INDEX notifications_broadcast_unsent ON notifications (created_at) WHERE broadcast_id IS NOT NULL AND sent_at IS NULL AND error IS NULL;
