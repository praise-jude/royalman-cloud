-- Website marketplace (lib/marketplace.js): customers list a website for sale; staff check each listing before it shows;
-- a buyer makes an offer (or buys at the asking price), the seller accepts, the buyer pays through Korapay and we HOLD
-- the money; the seller hands the site over, the buyer confirms (or 3 days pass with no complaint) and the money less
-- our fee goes to the seller's wallet, withdrawable like payment-link money. A dispute is decided by staff: release to
-- the seller, or refund to the buyer's wallet (withdrawable). Off until switched on (settings.site_market).

CREATE TABLE site_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  url text NOT NULL,
  category text NOT NULL,
  summary text NOT NULL,                 -- one line on the card
  description text NOT NULL,
  price bigint NOT NULL,                 -- asking, kobo
  monthly_revenue bigint,                -- the seller says (kobo); NULL = none yet
  monthly_visitors integer,              -- the seller says
  includes text[] NOT NULL DEFAULT '{}', -- domain, code, hosting, social, content, app
  tech text,
  accepts_offers boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'live', 'under_offer', 'sold', 'hidden', 'rejected')),
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_listings_status ON site_listings (status, created_at DESC);
CREATE INDEX site_listings_customer ON site_listings (customer_id);

CREATE TABLE site_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES site_listings(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount bigint NOT NULL,                -- kobo
  message text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined', 'withdrawn', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX site_offers_listing ON site_offers (listing_id, created_at DESC);
CREATE INDEX site_offers_buyer ON site_offers (buyer_id, created_at DESC);

CREATE TABLE site_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES site_listings(id) ON DELETE CASCADE,
  offer_id uuid NOT NULL REFERENCES site_offers(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  seller_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount bigint NOT NULL,                -- what the buyer pays (kobo)
  fee bigint NOT NULL,                   -- ours, taken from the seller's side
  reference text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'paid', 'delivered', 'completed', 'disputed', 'refunded', 'cancelled')),
  delivery_note text,
  dispute_reason text,
  dispute_by text,
  resolution text,
  paid_at timestamptz,
  delivered_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX site_deals_one_open ON site_deals (listing_id) WHERE status IN ('paid', 'delivered', 'disputed');
CREATE INDEX site_deals_status ON site_deals (status, created_at);
