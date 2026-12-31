-- Lagos VPS, resold by hand. Lagos plans have a fixed location and a supplier: a paid order waits as 'setup' until the
-- owner has bought the server from the supplier (Consolutech, no API) and pasted its IP and login in Admin → VPS.
-- The supplier renews automatically each month, so we track that date and warn the owner when the customer hasn't paid.
ALTER TABLE vps_plans ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE vps_plans ADD COLUMN IF NOT EXISTS supplier text;
ALTER TABLE vps_plans ADD COLUMN IF NOT EXISTS supplier_cost text;

ALTER TABLE vps ADD COLUMN IF NOT EXISTS login_user text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS supplier_ref text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS supplier_renews_at timestamptz;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS supplier_alerted text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS owner_alerted_at timestamptz;

-- Consolutech Lagos price list (Dec 2026), at their rate of ₦1,350 to $1, plus about 30%.
INSERT INTO vps_plans (id, name, vcpu, ram_gb, disk_gb, transfer_tb, extra, price_ngn, provider_types, active, on_sale, location, supplier, supplier_cost) VALUES
  ('lagos-1', 'Lagos VPS 1', 1, 1, 30, 0, NULL, 33500, '{}', true, true, 'lagos', 'Consolutech', '$19 a month'),
  ('lagos-2', 'Lagos VPS 2', 2, 2, 40, 0, NULL, 45500, '{}', true, true, 'lagos', 'Consolutech', '$26 a month'),
  ('lagos-3', 'Lagos VPS 3', 3, 3, 60, 0, NULL, 66500, '{}', true, true, 'lagos', 'Consolutech', '$38 a month'),
  ('lagos-4', 'Lagos VPS 4', 4, 4, 80, 0, NULL, 95000, '{}', true, true, 'lagos', 'Consolutech', '$54 a month')
ON CONFLICT (id) DO NOTHING;
