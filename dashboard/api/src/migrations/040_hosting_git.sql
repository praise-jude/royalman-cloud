-- Deploy a hosting website from GitHub (lib/hosting-git.js): the repo's files (or one folder of it, e.g. dist/)
-- become the site's public_html. Checked for new commits every few minutes, or at once through the site's own
-- push-hook address. A private repo is read with the customer's read-only token, kept sealed (age).
ALTER TABLE hosting_sites ADD COLUMN git_repo text;
ALTER TABLE hosting_sites ADD COLUMN git_branch text;
ALTER TABLE hosting_sites ADD COLUMN git_dir text;
ALTER TABLE hosting_sites ADD COLUMN git_token_enc text;
ALTER TABLE hosting_sites ADD COLUMN git_hook_key text;
ALTER TABLE hosting_sites ADD COLUMN git_auto boolean NOT NULL DEFAULT true;
ALTER TABLE hosting_sites ADD COLUMN git_sha text;
ALTER TABLE hosting_sites ADD COLUMN git_message text;
ALTER TABLE hosting_sites ADD COLUMN git_status text CHECK (git_status IN ('deploying', 'live', 'failed'));
ALTER TABLE hosting_sites ADD COLUMN git_error text;
-- git_failed_sha: a commit that failed is not retried automatically until a newer one arrives.
ALTER TABLE hosting_sites ADD COLUMN git_failed_sha text;
ALTER TABLE hosting_sites ADD COLUMN git_deployed_at timestamptz;
ALTER TABLE hosting_sites ADD COLUMN git_checked_at timestamptz;
CREATE UNIQUE INDEX hosting_sites_git_hook ON hosting_sites (git_hook_key) WHERE git_hook_key IS NOT NULL;
