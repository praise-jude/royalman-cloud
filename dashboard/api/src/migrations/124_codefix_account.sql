-- CodeFix account menu (website, VS Code, Chrome, Windows): feedback and guest passes.
-- Feedback: what a customer sends from "Send feedback", read by the owner in Admin → CodeFix.
CREATE TABLE IF NOT EXISTS codefix_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  source text NOT NULL,
  version text,
  kind text NOT NULL DEFAULT 'idea',
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX IF NOT EXISTS codefix_feedback_time ON codefix_feedback (created_at DESC);

-- Guest passes: a customer on a paid CodeFix plan shares a few passes a month; a friend who opens the link gets
-- CodeFix Pro for some days (once per person). Unused passes can be cancelled.
CREATE TABLE IF NOT EXISTS codefix_guest_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  owner_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  redeemed_by uuid REFERENCES customers(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  trial_until timestamptz
);
CREATE INDEX IF NOT EXISTS codefix_guest_passes_owner ON codefix_guest_passes (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS codefix_guest_passes_guest ON codefix_guest_passes (redeemed_by);
