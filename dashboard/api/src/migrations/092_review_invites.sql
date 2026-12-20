-- Review requests (routes/reviews-admin.js, portal/routes.js): the owner sends anyone a personal link by email or
-- WhatsApp; they leave a review without signing in. The owner can also add reviews by hand (one sent on WhatsApp,
-- said on the phone) and edit any review. Nothing is public until approved in Admin → Reviews, as before.
CREATE TABLE review_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  name text NOT NULL DEFAULT '',
  email text,
  phone text,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'link')),
  sent_by text,
  opened_at timestamptz,
  used_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '60 days',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_invites_created ON review_invites (created_at DESC);

-- Reviews no longer need an account (invited people, reviews added by the owner). One review per customer still holds.
ALTER TABLE reviews ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE reviews ADD COLUMN source text NOT NULL DEFAULT 'account' CHECK (source IN ('account', 'invite', 'admin'));
ALTER TABLE reviews ADD COLUMN invite_id uuid UNIQUE REFERENCES review_invites(id) ON DELETE SET NULL;
ALTER TABLE reviews ADD COLUMN edited_by text;
ALTER TABLE reviews ADD COLUMN edited_at timestamptz;
