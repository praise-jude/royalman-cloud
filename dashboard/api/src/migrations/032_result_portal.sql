-- School result portal (lib/results.js). A school (a customer) uploads each term's results; parents check them at
-- /results/<slug> with the student's admission number and a scratch-card PIN. Schools buy PINs from us in batches
-- (order item kind 'result_pins'); each PIN works a few times and only for the first student it was used for.
CREATE TABLE result_schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  motto text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  logo_url text,
  principal text NOT NULL DEFAULT '',
  pin_uses integer NOT NULL DEFAULT 5,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE result_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES result_schools(id) ON DELETE CASCADE,
  session text NOT NULL,                 -- e.g. 2026/2027
  term integer NOT NULL CHECK (term IN (1, 2, 3)),
  published boolean NOT NULL DEFAULT false,
  next_term_begins text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, session, term)
);

CREATE TABLE result_students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES result_schools(id) ON DELETE CASCADE,
  admission_no text NOT NULL,
  name text NOT NULL,
  UNIQUE (school_id, admission_no)
);

-- One row per student per term: class, scores and comments (scores as JSON: [{subject, ca, exam}]).
CREATE TABLE result_sheets (
  term_id uuid NOT NULL REFERENCES result_terms(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES result_students(id) ON DELETE CASCADE,
  class_name text NOT NULL,
  scores jsonb NOT NULL DEFAULT '[]',
  total numeric NOT NULL DEFAULT 0,
  average numeric NOT NULL DEFAULT 0,
  position integer,
  class_size integer,
  teacher_comment text NOT NULL DEFAULT '',
  principal_comment text NOT NULL DEFAULT '',
  PRIMARY KEY (term_id, student_id)
);

CREATE TABLE result_pins (
  pin text PRIMARY KEY,                  -- 12 digits
  serial text NOT NULL UNIQUE,           -- printed on the card, for support
  school_id uuid NOT NULL REFERENCES result_schools(id) ON DELETE CASCADE,
  batch text NOT NULL,
  student_id uuid REFERENCES result_students(id) ON DELETE SET NULL,
  uses integer NOT NULL DEFAULT 0,
  first_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_pins_school ON result_pins (school_id, batch);

-- Price per PIN (kobo) and the smallest batch; schools usually resell cards to parents for more.
INSERT INTO settings (key, value) VALUES ('result_pin_price', '{"kobo": 10000, "min": 50, "on_sale": false}') ON CONFLICT (key) DO NOTHING;

ALTER TABLE order_items DROP CONSTRAINT order_items_kind_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_kind_check CHECK (kind IN ('domain_register', 'domain_renew', 'domain_transfer', 'hosting', 'service', 'site_pro', 'dev_plan', 'wallet_topup', 'vps', 'number', 'result_pins'));
