-- A done-for-you package can include hosting: paying for it also opens a hosting account on this plan,
-- with the first month included. After that the hosting renews like any other (reminders, invoice, pause if unpaid).
ALTER TABLE service_packages ADD COLUMN IF NOT EXISTS hosting_plan text REFERENCES hosting_plans(id);

-- The website packages come with Starter hosting (owner's decision 2026-11-20: first month included, then monthly).
UPDATE service_packages SET hosting_plan = 'starter'
  WHERE id IN ('website-starter', 'online-starter') AND hosting_plan IS NULL AND EXISTS (SELECT 1 FROM hosting_plans WHERE id = 'starter');
UPDATE service_packages SET features = array_replace(features, 'Hosting included (no monthly fee)', 'First month of hosting included, then ₦2,500/month')
  WHERE id = 'website-starter';
