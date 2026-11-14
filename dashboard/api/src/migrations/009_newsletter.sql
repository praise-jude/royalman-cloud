-- Newsletter: anyone can sign up for news and offers on the website, no account needed (footer form).
-- Double opt-in: an address receives "news" broadcasts only after clicking the link in the confirmation email.
-- Every news email carries a one-click unsubscribe link, like the customers' (008_broadcasts.sql).
CREATE TABLE subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'unsubscribed')),
  confirm_token uuid NOT NULL DEFAULT gen_random_uuid(),
  unsubscribe_token uuid NOT NULL DEFAULT gen_random_uuid(),
  source text,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirm_sent_at timestamptz,
  confirmed_at timestamptz,
  unsubscribed_at timestamptz
);
CREATE UNIQUE INDEX subscribers_confirm_token ON subscribers (confirm_token);
CREATE UNIQUE INDEX subscribers_unsubscribe_token ON subscribers (unsubscribe_token);

-- A notification goes to a customer or to a newsletter subscriber.
ALTER TABLE notifications ADD COLUMN subscriber_id uuid REFERENCES subscribers(id);
