-- Admin → Marketing: the cards (images with their write-ups), what has been posted where, and the connected accounts.
-- Facebook and LinkedIn post by themselves at the chosen times; WhatsApp and TikTok are one tap on the phone, and the tap is recorded here too.
CREATE TABLE marketing_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand text NOT NULL,                    -- royalman, inventra, wealthora … (free text)
  title text NOT NULL,
  caption text NOT NULL DEFAULT '',       -- the write-up that goes with the card (it carries the link and hashtags)
  position int NOT NULL DEFAULT 0,        -- order inside its brand
  image bytea NOT NULL,
  mime text NOT NULL DEFAULT 'image/png',
  auto boolean NOT NULL DEFAULT true,     -- may the autopilot post it on Facebook / LinkedIn (off for cards that need care, e.g. betting)
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_cards_brand ON marketing_cards (brand, position);

CREATE TABLE marketing_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES marketing_cards(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('facebook', 'linkedin', 'whatsapp', 'tiktok')),
  how text NOT NULL CHECK (how IN ('auto', 'manual')),
  status text NOT NULL CHECK (status IN ('posting', 'posted', 'failed')),
  slot text,                              -- "2026-12-15 09:00": one try for each scheduled time, never two
  external_id text,
  error text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX marketing_posts_platform ON marketing_posts (platform, at DESC);
CREATE INDEX marketing_posts_card ON marketing_posts (card_id, platform);
CREATE UNIQUE INDEX marketing_posts_slot ON marketing_posts (platform, slot) WHERE slot IS NOT NULL;

-- Connected accounts. The token is sealed like the other secrets and is never sent back to the browser.
CREATE TABLE marketing_accounts (
  platform text PRIMARY KEY CHECK (platform IN ('facebook', 'linkedin')),
  token_enc text NOT NULL,
  account_id text NOT NULL,               -- Facebook Page id, LinkedIn member id
  account_name text,
  expires_at timestamptz,                 -- LinkedIn tokens last about 60 days; a Page token from Facebook doesn't expire
  updated_at timestamptz NOT NULL DEFAULT now()
);
