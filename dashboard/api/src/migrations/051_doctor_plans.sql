-- AI Website Doctor plans (owner, 2026-12-02): websites hosted with us keep a free basic Doctor; watching websites
-- hosted elsewhere and the extra features need Basic (₦3,000/month) or Pro (₦7,500/month); yearly = 10 months.
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, on_sale, sort) VALUES
  ('doctor_basic', 'Website Doctor Basic', 'Watch up to 3 websites hosted anywhere, checked every 30 minutes, with AI explanations, email alerts and one-click safe repairs on websites hosted with us.',
   300000, 3000000, '{"sites": 3, "minInterval": 30, "autoRepairs": false, "whatsapp": false, "scansPerDay": 10}', true, 30),
  ('doctor_pro', 'Website Doctor Pro', 'Watch up to 20 websites, checked every 5 minutes, automatic repairs, WhatsApp alerts and priority scans.',
   750000, 7500000, '{"sites": 20, "minInterval": 5, "autoRepairs": true, "whatsapp": true, "scansPerDay": 50}', true, 31)
ON CONFLICT (id) DO NOTHING;
-- Over a plan's limits (it ended): extra outside websites are paused, never deleted.
ALTER TABLE doctor_sites ADD COLUMN paused boolean NOT NULL DEFAULT false;
