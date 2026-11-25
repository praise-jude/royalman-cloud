-- Hosting orders used to leave a provisioning_jobs row that nothing runs (the hosting worker sets hosting up), so
-- it sat 'queued' forever and made the public status page show domain registration as degraded.
UPDATE provisioning_jobs SET status = 'done', updated_at = now() WHERE kind = 'hosting' AND status = 'queued';
