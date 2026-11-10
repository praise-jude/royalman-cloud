-- Customer inbox: account notifications (receipts, service updates, messages from the team) shown under the bell in
-- My account. read_at marks what the customer has seen; sender is the staff member who wrote a direct message.
ALTER TABLE notifications ADD COLUMN read_at timestamptz;
ALTER TABLE notifications ADD COLUMN sender text;
CREATE INDEX notifications_customer ON notifications (customer_id, created_at DESC);
-- Older notifications aren't "new" to anyone.
UPDATE notifications SET read_at = created_at;
