-- Hosting plans: promise only what is built. Upload is SFTP (no Git deploy yet) and there is no staging copy yet;
-- one-click WordPress is on every plan. Only rows still carrying the original wording change (an owner's edit wins).
UPDATE hosting_plans SET features = ARRAY['Free SSL', '1 website', 'File upload (SFTP)', 'One-click WordPress']
  WHERE id = 'starter' AND features = ARRAY['Free SSL', '1 website', 'Git deploy or upload'];
UPDATE hosting_plans SET features = ARRAY['Free SSL', 'Up to 15 websites', 'Daily backups, 14 days kept', 'Uptime monitoring']
  WHERE id = 'professional' AND features = ARRAY['Free SSL', 'Up to 15 websites', 'Staging environment', 'Uptime monitoring'];
UPDATE hosting_plans SET description = 'Higher limits for busy sites, with monitoring.'
  WHERE id = 'professional' AND description = 'Higher limits, staging and monitoring.';
