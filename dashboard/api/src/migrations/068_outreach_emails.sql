-- Every email the owner sends a client from the SEO engine or the Website Doctor, so they can see who to follow up.
CREATE TABLE outreach_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email text NOT NULL,
  domain text NOT NULL DEFAULT '',          -- the website it was about, without www.
  subject text NOT NULL,
  body text NOT NULL DEFAULT '',
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outreach_emails_sent ON outreach_emails (sent_at DESC);

-- The ones already sent are in the audit log (without their text).
INSERT INTO outreach_emails (to_email, domain, subject, sent_at)
SELECT lower(detail->>'to'), COALESCE(regexp_replace(lower(substring(detail->>'subject' FROM '^Your website (\S+)$')), '^www\.', ''), ''), detail->>'subject', at
FROM audit_log WHERE action = 'outreach.email' AND detail->>'to' IS NOT NULL AND detail->>'subject' IS NOT NULL;
