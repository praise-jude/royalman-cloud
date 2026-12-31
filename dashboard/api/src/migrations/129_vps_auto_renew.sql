-- VPS auto-renewal from the wallet (lib/vps-sale.js): the customer switches it on per server; a few days before the end
-- (9 for Lagos servers, before the supplier charges us) one month is paid from the wallet. auto_renewed_for stops a
-- second charge for the same period; low_balance_for stops repeat "top up" emails.
ALTER TABLE vps ADD COLUMN IF NOT EXISTS auto_renew boolean NOT NULL DEFAULT false;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS auto_renewed_for timestamptz;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS low_balance_for timestamptz;
