-- Google Maps & reviews (lib/reviews.js): a business gets a review page (royalmancloud.com/r/<code>) with a QR code,
-- asks its customers by WhatsApp (free) or SMS (wallet), and sees ratings, Google clicks and private feedback.
-- Everyone is offered the Google review button (Google forbids sending only happy customers there).
INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, category) VALUES
('google-maps-setup', 'Google Maps setup', 'Show up on Google Maps when people search near you',
 'We create or fix your Google Business Profile so customers find you on Google Maps and Search: correct name, address, phone, opening hours, photos and website, verified with Google. You also get your review page and QR code, with the review collector free for the first month.',
 ARRAY['Google Business Profile created or fixed', 'Address, phone, hours, photos and website set', 'Verified on Google Maps', 'Your review link and printable QR code', 'Review collector free for 1 month', 'Before-and-after listing check'],
 2500000, 'once', false, 5, false, 62, 'service'),
('reviews-monthly', 'Review collector', 'More 5-star Google reviews, every month',
 'After each sale, send your customer a short message (WhatsApp or SMS) asking them to rate you. Every customer can post on Google in one tap, and anyone unhappy can also tell you privately first so you can make it right. See your ratings, Google clicks and feedback in your account.',
 ARRAY['Your own review page and QR code to print', 'Ask customers by WhatsApp (free) or SMS', 'One-tap button to your Google review page', 'Private feedback sent to you straight away', 'Ratings and Google clicks in your account', 'Cancel any time'],
 750000, 'monthly', false, 1, false, 63, 'service')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE review_pages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code         text NOT NULL UNIQUE,                 -- royalmancloud.com/r/<code>
  business     text NOT NULL,
  google_url   text,                                 -- where "Post on Google" goes (their write-a-review link)
  maps_url     text,
  place_id     text,
  active       boolean NOT NULL DEFAULT true,
  listing      jsonb,                                -- last Google Maps check
  listing_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_pages_customer ON review_pages (customer_id);

CREATE TABLE review_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id       uuid NOT NULL REFERENCES review_pages(id) ON DELETE CASCADE,
  token         text UNIQUE,                         -- in the link sent to one customer (QR / shared-link visitors get one on their first answer)
  name          text,
  phone         text,
  channel       text NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'link')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  opened_at     timestamptz,
  rating        smallint CHECK (rating BETWEEN 1 AND 5),
  google_at     timestamptz,                         -- pressed "Post on Google"
  feedback      text,                                -- private message to the business
  contact       text,
  responded_at  timestamptz
);
CREATE INDEX review_requests_page ON review_requests (page_id, created_at DESC);

-- Free use given by the owner (Admin → Google reviews), e.g. for his own businesses or a trial.
CREATE TABLE review_access (
  customer_id  uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
