-- Customer reviews shown on the home page. Only customers who have paid at least one invoice can write one, one
-- review each (they can edit it). Nothing is public until the owner approves it in Admin → Reviews; editing an
-- approved review sends it back for approval.
CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL,
  display_name text NOT NULL,                  -- how they want to be named, e.g. "Ada O."
  business text,                               -- optional, e.g. "Ada's Fabrics, Aba"
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz
);
CREATE INDEX reviews_public ON reviews (status, approved_at DESC);
