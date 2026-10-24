-- Royalman Cloud dashboard schema. Secrets are stored only as age ciphertext (*_enc) or SHA-256 hashes (*_hash).

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'developer', 'readonly')),
  app_scope text[],
  scope_label text,
  totp_secret_enc text,
  totp_enabled boolean NOT NULL DEFAULT false,
  totp_last_counter bigint,
  disabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_verified boolean NOT NULL DEFAULT false,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  user_id uuid,
  actor text NOT NULL,
  action text NOT NULL,
  target text,
  detail jsonb,
  ip text
);
CREATE INDEX audit_at ON audit_log(at DESC);

CREATE TABLE apps (
  id text PRIMARY KEY,
  name text NOT NULL,
  repo text NOT NULL,
  branch text NOT NULL DEFAULT 'main',
  domain text,
  stack text NOT NULL DEFAULT 'Node.js',
  stack_config jsonb,
  container_port integer NOT NULL DEFAULT 3000,
  health_path text NOT NULL DEFAULT '/health',
  build_cmd text,
  start_cmd text,
  worker_cmd text,
  test_cmd text,
  web_limits text NOT NULL DEFAULT '1 CPU · 1 GB',
  worker_limits text,
  storage jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('running', 'stopped', 'staging', 'draft', 'high_load', 'failed')),
  current_sha text,
  previous_sha text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deployments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id text NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  sha text,
  message text,
  kind text NOT NULL DEFAULT 'deploy' CHECK (kind IN ('deploy', 'rollback')),
  status text NOT NULL CHECK (status IN ('running', 'live', 'failed', 'kept', 'rolled_back', 'staging')),
  step integer NOT NULL DEFAULT 0,
  steps jsonb NOT NULL DEFAULT '[]',
  log text NOT NULL DEFAULT '',
  error text,
  triggered_by text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX deployments_app ON deployments(app_id, started_at DESC);

CREATE TABLE env_vars (
  app_id text NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  key text NOT NULL,
  value_enc text NOT NULL,
  preview text,
  scope text NOT NULL CHECK (scope IN ('runtime', 'secret', 'build')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (app_id, key)
);

CREATE TABLE domains (
  host text PRIMARY KEY,
  app_id text REFERENCES apps(id) ON DELETE SET NULL,
  target_label text NOT NULL,
  private boolean NOT NULL DEFAULT false,
  acme_dns01 boolean NOT NULL DEFAULT false,
  last_check jsonb,
  last_checked_at timestamptz
);

CREATE TABLE integrations (
  id text PRIMARY KEY,
  name text NOT NULL,
  initials text NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  env_key text NOT NULL,
  apps text[] NOT NULL DEFAULT '{}',
  value_enc text,
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('on', 'todo', 'warn')),
  rotated_at timestamptz,
  expires_at timestamptz
);

CREATE TABLE public_apis (
  id text PRIMARY KEY,
  name text NOT NULL,
  path_prefix text NOT NULL UNIQUE,
  auth text NOT NULL,
  required_scope text,
  hmac_required boolean NOT NULL DEFAULT false,
  rate_per_min integer NOT NULL DEFAULT 60,
  status text NOT NULL DEFAULT 'LIVE'
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  hmac_secret_enc text,
  scopes text[] NOT NULL,
  rate_per_min integer NOT NULL DEFAULT 60,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_used_at timestamptz
);

CREATE TABLE api_usage (
  key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  day date NOT NULL,
  calls bigint NOT NULL DEFAULT 0,
  rejected bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, day)
);

CREATE TABLE vps_plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  vcpu integer NOT NULL,
  ram_gb integer NOT NULL,
  disk_gb integer NOT NULL,
  transfer_tb integer NOT NULL,
  extra text,
  price_ngn integer NOT NULL,
  provider_types jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  provider text NOT NULL,
  pool text NOT NULL,
  provider_id text,
  plan_id text NOT NULL REFERENCES vps_plans(id),
  customer_id uuid REFERENCES customers(id),
  owner text NOT NULL CHECK (owner IN ('customer', 'internal')),
  os text NOT NULL,
  ipv4 text,
  status text NOT NULL DEFAULT 'pending_payment',
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vps_id uuid NOT NULL REFERENCES vps(id) ON DELETE CASCADE,
  provider_ref text,
  kind text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  vps_id uuid REFERENCES vps(id),
  plan_id text NOT NULL REFERENCES vps_plans(id),
  amount_kobo bigint NOT NULL,
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid REFERENCES invoices(id),
  provider text NOT NULL DEFAULT 'paystack',
  event text NOT NULL,
  reference text NOT NULL,
  amount_kobo bigint,
  raw jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, event, reference)
);

CREATE TABLE vpn_nodes (
  id text PRIMARY KEY,
  city text NOT NULL,
  host text NOT NULL,
  peers integer,
  status text NOT NULL DEFAULT 'SOON',
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE vpn_plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  price text NOT NULL,
  limits text NOT NULL,
  env text NOT NULL,
  subs text NOT NULL,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE vpn_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ip text NOT NULL UNIQUE,
  public_key text NOT NULL UNIQUE,
  quota_gb integer NOT NULL DEFAULT 50,
  rx_bytes bigint NOT NULL DEFAULT 0,
  tx_bytes bigint NOT NULL DEFAULT 0,
  last_handshake timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE TABLE host_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  result text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE databases (
  name text PRIMARY KEY,
  engine text NOT NULL,
  app_label text NOT NULL,
  location text NOT NULL CHECK (location IN ('private', 'external')),
  backup_time text NOT NULL,
  note text,
  size_label text,
  conns_label text
);

CREATE TABLE backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  what text NOT NULL,
  dest text NOT NULL,
  size_label text,
  status text NOT NULL,
  ok boolean NOT NULL DEFAULT true,
  finished_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE forex_accounts (
  id text PRIMARY KEY,
  name text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('metaapi', 'mt5')),
  meta text NOT NULL,
  region text NOT NULL,
  status text NOT NULL,
  live boolean NOT NULL DEFAULT false,
  executor_enabled boolean NOT NULL DEFAULT false,
  max_lot numeric,
  daily_loss_limit numeric
);

CREATE TABLE ai_routes (
  app text PRIMARY KEY,
  primary_model text NOT NULL,
  fallback_model text NOT NULL,
  task text NOT NULL,
  key_alias text,
  budget_usd numeric NOT NULL,
  spent_usd numeric NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);
