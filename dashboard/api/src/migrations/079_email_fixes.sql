-- The paid Email Doctor fix runs by itself (lib/email-fix.js): where each paid request has got to.
CREATE TABLE email_fixes (
  request_id uuid PRIMARY KEY REFERENCES service_requests(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  instructed_at timestamptz,
  escalated_at timestamptz,
  score integer,
  manual boolean NOT NULL DEFAULT false
);

UPDATE service_packages SET
  description = 'As soon as you pay, we email you the exact settings to add to your domain, check it automatically until your mail passes, and tell you when it is fixed. Stuck? Our team adds them with you.',
  features = ARRAY['Exact SPF and DMARC records written for your domain', 'DKIM steps for your email provider', 'Automatic re-checks until your mail passes', 'Help from our team if you get stuck']
WHERE id = 'email-doctor-fix';
