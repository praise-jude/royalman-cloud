-- Web hosting accounts (docs/HOSTING.md). A paid 'hosting' order item creates a hosting_services row
-- (pending_provisioning); lib/hosting.js turns it into a Linux account on the server via scripts/linux/hostctl.mjs.
-- account: the Linux user, e.g. hk3m9qz
ALTER TABLE hosting_services ADD COLUMN account text UNIQUE;
ALTER TABLE hosting_services ADD COLUMN paid_until timestamptz;
ALTER TABLE hosting_services ADD COLUMN last_error text;
ALTER TABLE hosting_services ADD COLUMN disk_mb integer;
ALTER TABLE hosting_services ADD COLUMN disk_checked_at timestamptz;

-- Every website on an account: the temporary h-<account>.<base> address and the customer's own domains.
CREATE TABLE hosting_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES hosting_services(id) ON DELETE CASCADE,
  domain text NOT NULL UNIQUE,
  temporary boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed')),  -- live on the server?
  cf_id text,                                     -- Cloudflare custom hostname (own domains)
  cf_status text,                                 -- pending / active / failed at Cloudflare
  cf_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hosting_sites_service ON hosting_sites (service_id);

-- Customer databases (MariaDB), named <account>_<name>.
CREATE TABLE hosting_databases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES hosting_services(id) ON DELETE CASCADE,
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
