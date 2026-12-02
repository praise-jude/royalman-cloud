-- Three products sold to customers (portal/devapi.js, portal/agency-reports.js), each off until the owner switches it on:
--   OTP / verification API (settings.otp_api), WhatsApp API (settings.wa_api), agency client reports (settings.agency_reports).

-- One code sent by the OTP API. Only a hash of the code is kept; it is spent once, expires, and allows 5 tries.
CREATE TABLE api_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('live', 'test')),
  phone text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  verified_at timestamptz,
  cost bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'verified', 'expired', 'locked')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_otps_recent ON api_otps (customer_id, phone, created_at DESC);

-- One WhatsApp message sent through the WhatsApp API (live keys only; the sandbox keeps nothing).
CREATE TABLE api_wa_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  idem_key text NOT NULL,
  phone text NOT NULL,
  template text NOT NULL,
  cost bigint NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  provider_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idem_key)
);
CREATE INDEX api_wa_messages_day ON api_wa_messages (customer_id, created_at DESC);

-- Agencies' client websites and the branded monthly health reports made for them.
CREATE TABLE agency_report_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  domain text NOT NULL,
  client_name text NOT NULL,
  monthly boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, domain)
);
CREATE TABLE agency_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES agency_report_sites(id) ON DELETE CASCADE,
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  period text NOT NULL,                 -- YYYY-MM
  token text NOT NULL UNIQUE,           -- the private link the agency shares with its client
  health integer,
  data jsonb NOT NULL,
  cost bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agency_reports_site ON agency_reports (site_id, created_at DESC);
