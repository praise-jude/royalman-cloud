-- Client websites running the Royalman Care WordPress plugin, and the jobs sent to them.
CREATE TABLE wp_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text NOT NULL UNIQUE,
  key_hash text NOT NULL UNIQUE,
  report jsonb,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wp_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES wp_sites(id) ON DELETE CASCADE,
  kind text NOT NULL,
  args jsonb NOT NULL DEFAULT '{}',
  sent_at timestamptz,
  done_at timestamptz,
  ok boolean,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wp_commands_site ON wp_commands (site_id, created_at DESC);
