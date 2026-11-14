-- Site Builder (lib/sites.js): a customer's one-page website at <slug>.<APPS_BASE_DOMAIN>, served by the app router.
-- content is the draft being edited; published_content is what visitors see (copied on Publish).
CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  template text NOT NULL,
  content jsonb NOT NULL,
  published_template text,
  published_content jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'suspended')),
  plan text NOT NULL DEFAULT 'free',
  suspended_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX sites_customer ON sites (customer_id);

-- Photos customers upload (resized in the browser first). Served publicly by id; only JPEG/PNG/WebP are accepted.
CREATE TABLE site_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  mime text NOT NULL,
  bytes bytea NOT NULL,
  size integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_images_customer ON site_images (customer_id);

-- Messages visitors send through a site's contact form; the owner also gets an email.
CREATE TABLE site_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name text NOT NULL,
  reply text NOT NULL,
  message text NOT NULL,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX site_messages_site ON site_messages (site_id, created_at DESC);
