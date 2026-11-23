-- Customer VPS sales through the normal cart (order item kind 'vps'). A paid order makes a 'queued' row here;
-- the admin service creates the server at Hetzner, keeps the root password sealed, and renews/suspends by paid_until.
ALTER TABLE vps ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS order_item_id uuid UNIQUE;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS root_password_enc text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS ssh_key text;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS reminded_for timestamptz;
ALTER TABLE vps ADD COLUMN IF NOT EXISTS error text;

-- Only plans switched on here can be bought; existing customers can always renew.
ALTER TABLE vps_plans ADD COLUMN IF NOT EXISTS on_sale boolean NOT NULL DEFAULT false;

-- Hetzner CX23: 2 vCPU · 4 GB · 40 GB SSD · 20 TB, ₦18,000/month (owner-approved 2026-11-23). Off until tested.
INSERT INTO vps_plans (id, name, vcpu, ram_gb, disk_gb, transfer_tb, extra, price_ngn, provider_types, active, on_sale)
VALUES ('cloud-2', 'Cloud VPS 2', 2, 4, 40, 20, NULL, 18000, '{"hetzner": "cx23"}', true, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro', 'dev_plan', 'wallet_topup', 'vps'));
