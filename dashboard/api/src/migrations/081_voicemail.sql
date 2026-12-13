-- Voicemail for virtual numbers (lib/voicemail.js). A number with voicemail on is answered by our call script at
-- the carrier: it rings the customer's phone when forwarding is on, and records a message when nobody answers.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail boolean NOT NULL DEFAULT false;
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail_greeting text;
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail_ring_seconds integer NOT NULL DEFAULT 20;
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail_email boolean NOT NULL DEFAULT true;
-- When it was last switched on and off: calls in between are billed by the call script, not from call records.
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail_on_at timestamptz;
ALTER TABLE phone_numbers ADD COLUMN IF NOT EXISTS voicemail_off_at timestamptz;

-- Calls in progress: the carrier's recording notice names only the call, so remember who was calling.
CREATE TABLE IF NOT EXISTS voice_calls (
  call_id text PRIMARY KEY,
  number_id uuid NOT NULL REFERENCES phone_numbers(id) ON DELETE CASCADE,
  from_number text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS voicemails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number_id uuid NOT NULL REFERENCES phone_numbers(id) ON DELETE CASCADE,
  call_id text NOT NULL UNIQUE,
  from_number text,
  seconds integer NOT NULL DEFAULT 0,
  audio bytea NOT NULL,
  heard boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voicemails_number ON voicemails (number_id, created_at DESC);
CREATE TABLE IF NOT EXISTS number_blocked_callers (
  number_id uuid NOT NULL REFERENCES phone_numbers(id) ON DELETE CASCADE,
  caller text NOT NULL,
  PRIMARY KEY (number_id, caller)
);
INSERT INTO settings (key, value) VALUES ('number_voicemail', '{"on_sale": true}') ON CONFLICT (key) DO NOTHING;
