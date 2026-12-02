-- Networks drop bulk SMS sent between 8pm and 8am (Lagos). Such sends wait as 'scheduled' (numbers kept until sent,
-- nothing charged yet) and go out at 8am; the customer can cancel before then.
ALTER TABLE sms_campaigns ADD COLUMN send_at timestamptz;
ALTER TABLE sms_campaigns ADD COLUMN numbers text[];
ALTER TABLE sms_campaigns ADD COLUMN note text;
ALTER TABLE sms_campaigns DROP CONSTRAINT IF EXISTS sms_campaigns_status_check;
ALTER TABLE sms_campaigns ADD CONSTRAINT sms_campaigns_status_check CHECK (status IN ('scheduled', 'sending', 'sent', 'partial', 'failed', 'cancelled'));
CREATE INDEX sms_campaigns_scheduled ON sms_campaigns (send_at) WHERE status = 'scheduled';
