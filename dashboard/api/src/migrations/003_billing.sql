-- Domain reseller, hosting and billing. Money is integer minor units (kobo for NGN).
-- Reversible: see 003_billing.down.sql. Service status, payment status and provisioning status are kept separate.

ALTER TABLE customers ADD COLUMN password_hash text;
ALTER TABLE customers ADD COLUMN email_verified_at timestamptz;
ALTER TABLE customers ADD COLUMN phone text;
ALTER TABLE customers ADD COLUMN company text;
ALTER TABLE customers ADD COLUMN country text NOT NULL DEFAULT 'NG';
ALTER TABLE customers ADD COLUMN address jsonb;
ALTER TABLE customers ADD COLUMN totp_secret_enc text;
ALTER TABLE customers ADD COLUMN totp_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE customers ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'restricted', 'suspended', 'closed'));
ALTER TABLE customers ADD COLUMN last_login_at timestamptz;

CREATE TABLE customer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE customer_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('verify_email', 'reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

CREATE TABLE domain_providers (
  id text PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('resellerclub', 'simulator')),
  mode text NOT NULL CHECK (mode IN ('sandbox', 'live')),
  enabled boolean NOT NULL DEFAULT false,
  notes text
);

CREATE TABLE domain_extensions (
  tld text PRIMARY KEY,
  provider_id text NOT NULL REFERENCES domain_providers(id),
  enabled boolean NOT NULL DEFAULT false,
  transfer_supported boolean NOT NULL DEFAULT true,
  min_years integer NOT NULL DEFAULT 1,
  max_years integer NOT NULL DEFAULT 10,
  requirements text,
  provider_product_key text,          -- e.g. ResellerClub product key used by the price API
  verified_at timestamptz,            -- set only after a real sandbox/live check of this TLD with the provider
  sort integer NOT NULL DEFAULT 100
);

CREATE TABLE domain_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tld text NOT NULL REFERENCES domain_extensions(tld) ON DELETE CASCADE,
  currency text NOT NULL DEFAULT 'NGN',
  wholesale_register bigint NOT NULL,
  wholesale_renew bigint NOT NULL,
  wholesale_transfer bigint NOT NULL,
  retail_register bigint NOT NULL,
  retail_renew bigint NOT NULL,
  retail_transfer bigint NOT NULL,
  min_markup_pct numeric NOT NULL DEFAULT 10,
  promo_register bigint,
  promo_ends_at timestamptz,
  tax_pct numeric NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'sync')),
  wholesale_synced_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  UNIQUE (tld, currency)
);

CREATE TABLE domain_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  provider_id text REFERENCES domain_providers(id),
  provider_contact_id text,
  name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  company text,
  address jsonb NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  name text NOT NULL UNIQUE,
  tld text NOT NULL REFERENCES domain_extensions(tld),
  provider_id text NOT NULL REFERENCES domain_providers(id),
  provider_order_id text,
  status text NOT NULL CHECK (status IN ('pending_payment', 'registration_pending', 'active', 'renewal_due', 'expired', 'transfer_pending', 'suspended', 'failed')),
  registered_at timestamptz,
  expires_at timestamptz,
  auto_renew boolean NOT NULL DEFAULT false,
  locked boolean NOT NULL DEFAULT true,
  nameservers text[] NOT NULL DEFAULT '{}',
  contact_id uuid REFERENCES domain_contacts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX domains_customer ON customer_domains(customer_id);
CREATE INDEX domains_expiry ON customer_domains(expires_at) WHERE status IN ('active', 'renewal_due');

CREATE TABLE dns_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL UNIQUE REFERENCES customer_domains(id) ON DELETE CASCADE,
  provider_zone_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE dns_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES dns_zones(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'SRV')),
  name text NOT NULL,
  value text NOT NULL,
  ttl integer NOT NULL DEFAULT 3600,
  priority integer,
  sync_status text NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'failed')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hosting_plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL,
  sites integer NOT NULL,
  storage_gb integer NOT NULL,
  ram_mb integer NOT NULL,
  cpu numeric NOT NULL,
  bandwidth_gb integer NOT NULL,
  backups text NOT NULL,
  features text[] NOT NULL DEFAULT '{}',
  price_monthly bigint NOT NULL,
  price_annual bigint NOT NULL,
  currency text NOT NULL DEFAULT 'NGN',
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE hosting_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  plan_id text NOT NULL REFERENCES hosting_plans(id),
  domain_name text,
  app_id text REFERENCES apps(id),
  status text NOT NULL CHECK (status IN ('pending_provisioning', 'provisioning', 'active', 'suspended', 'failed', 'cancellation_scheduled', 'terminated')),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  suspended_at timestamptz,
  terminate_after timestamptz
);
CREATE INDEX hosting_customer ON hosting_services(customer_id);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  status text NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'paid', 'fulfilling', 'completed', 'partially_failed', 'failed', 'cancelled', 'refunded')),
  currency text NOT NULL DEFAULT 'NGN',
  subtotal bigint NOT NULL,
  tax bigint NOT NULL DEFAULT 0,
  total bigint NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX orders_customer ON orders(customer_id, created_at DESC);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting')),
  description text NOT NULL,
  ref jsonb NOT NULL,
  unit_price bigint NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  amount bigint NOT NULL,
  wholesale_cost bigint,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'provisioning', 'done', 'failed', 'uncertain', 'refunded')),
  result jsonb
);

ALTER TABLE invoices ALTER COLUMN plan_id DROP NOT NULL;
ALTER TABLE invoices ADD COLUMN order_id uuid REFERENCES orders(id);
ALTER TABLE invoices ADD COLUMN number text UNIQUE;
ALTER TABLE invoices ADD COLUMN currency text NOT NULL DEFAULT 'NGN';
ALTER TABLE invoices ADD COLUMN tax_kobo bigint NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN due_at timestamptz;

ALTER TABLE payments ADD COLUMN status text NOT NULL DEFAULT 'received';
ALTER TABLE payments ADD COLUMN provider_txn_id text;
ALTER TABLE payments ADD COLUMN verified_at timestamptz;

CREATE TABLE payment_webhook_events (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  event_id text NOT NULL,
  event text NOT NULL,
  reference text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  result text,
  UNIQUE (provider, event_id)
);

CREATE TABLE provisioning_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid NOT NULL UNIQUE REFERENCES order_items(id),
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'uncertain', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provisioning_due ON provisioning_jobs(next_run_at) WHERE status IN ('queued', 'uncertain');

CREATE TABLE provider_transactions (
  id bigserial PRIMARY KEY,
  provider_id text NOT NULL,
  op text NOT NULL,
  idempotency_key text,
  subject text,
  ok boolean NOT NULL,
  http_status integer,
  response jsonb,
  cost_minor bigint,
  currency text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_tx_key ON provider_transactions(idempotency_key);

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_item_id uuid REFERENCES order_items(id),
  invoice_id uuid REFERENCES invoices(id),
  amount bigint NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'processed', 'failed', 'rejected')),
  provider_ref text,
  requested_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  kind text NOT NULL CHECK (kind IN ('domain', 'hosting')),
  ref_id uuid NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz,            -- NULL until the registrar publishes the expiry date
  status text NOT NULL CHECK (status IN ('active', 'renewal_due', 'grace', 'suspended', 'cancelled', 'expired')),
  auto_renew boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, ref_id)
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES customers(id),
  kind text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  dedupe_key text UNIQUE,
  sent_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awaiting_customer', 'awaiting_staff', 'closed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_kind text NOT NULL CHECK (author_kind IN ('customer', 'staff')),
  author_name text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE order_number_seq START 1001;
CREATE SEQUENCE invoice_number_seq START 1001;
CREATE SEQUENCE ticket_number_seq START 1001
