-- Deploy from GitHub, part 2: builds (npm/pnpm/yarn, Python), apps (Node/Python services behind nginx), deploy history
-- with one-click rollback, deploy logs, secret keys (environment variables) and preview links per branch.
-- git_mode: auto = detected from the repo's files; static = always files; app = always a server process.
ALTER TABLE hosting_sites ADD COLUMN git_mode text NOT NULL DEFAULT 'auto' CHECK (git_mode IN ('auto', 'static', 'app'));
ALTER TABLE hosting_sites ADD COLUMN git_install_cmd text;
ALTER TABLE hosting_sites ADD COLUMN git_build_cmd text;
ALTER TABLE hosting_sites ADD COLUMN git_start_cmd text;
-- What is live now: the release folder on the server, and how it runs.
ALTER TABLE hosting_sites ADD COLUMN git_release text;
ALTER TABLE hosting_sites ADD COLUMN git_runtime text CHECK (git_runtime IN ('static', 'node', 'python'));
ALTER TABLE hosting_sites ADD COLUMN git_framework text;
-- git_skip_sha: after a rollback, the commit that was rolled back from isn't deployed again by itself.
ALTER TABLE hosting_sites ADD COLUMN git_skip_sha text;
ALTER TABLE hosting_sites ADD COLUMN git_previews boolean NOT NULL DEFAULT false;
ALTER TABLE hosting_sites ADD COLUMN git_preview_key text;
-- The local port of the site's app (nginx → 127.0.0.1:<port>), given once and kept.
ALTER TABLE hosting_sites ADD COLUMN run_port integer UNIQUE CHECK (run_port BETWEEN 21000 AND 29999);

CREATE TABLE hosting_deploys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES hosting_sites(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('deploy', 'rollback', 'preview')),
  trigger text NOT NULL DEFAULT 'push' CHECK (trigger IN ('push', 'manual', 'connect', 'rollback', 'settings')),
  branch text,
  sha text,
  message text,
  status text NOT NULL DEFAULT 'building' CHECK (status IN ('building', 'ready', 'failed')),
  error text,
  log text,
  -- the release folder this deploy made (NULL once the server no longer keeps it)
  release text,
  runtime text,
  framework text,
  spa boolean NOT NULL DEFAULT false,
  start_cmd text,
  size_mb numeric,
  preview_host text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX hosting_deploys_site ON hosting_deploys (site_id, created_at DESC);

-- Secret keys for the build and the app, sealed (age); the panel only ever shows the names.
CREATE TABLE hosting_env (
  site_id uuid NOT NULL REFERENCES hosting_sites(id) ON DELETE CASCADE,
  key text NOT NULL,
  value_enc text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, key)
);

-- Preview links: one per branch (other than the live one), at <branch>--<key>.<base domain>.
CREATE TABLE hosting_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES hosting_sites(id) ON DELETE CASCADE,
  branch text NOT NULL,
  slug text NOT NULL,
  host text NOT NULL UNIQUE,
  sha text,
  failed_sha text,
  status text CHECK (status IN ('building', 'live', 'failed')),
  error text,
  deployed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, branch),
  UNIQUE (site_id, slug)
);
