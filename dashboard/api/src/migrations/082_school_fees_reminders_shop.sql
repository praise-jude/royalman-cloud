-- School fees (lib/school-fees.js): a school bills its students for a term; parents pay by a private link (card or
-- transfer through Korapay) or at the school (recorded by the school). Online money goes to the school's wallet.
CREATE TABLE school_fee_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES result_schools(id) ON DELETE CASCADE,
  session text NOT NULL,
  term integer NOT NULL CHECK (term IN (1, 2, 3)),
  title text NOT NULL,
  amount bigint NOT NULL,                -- the usual amount per student (kobo)
  due_date date,
  lock_results boolean NOT NULL DEFAULT false,   -- hold this term's result until the fees are paid
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, session, term, title)
);

CREATE TABLE school_fee_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES school_fee_bills(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES result_students(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,             -- the parent's private link: /fees/<code>
  class_name text NOT NULL DEFAULT '',
  amount bigint NOT NULL,
  paid bigint NOT NULL DEFAULT 0,
  parent_name text NOT NULL DEFAULT '',
  parent_phone text NOT NULL DEFAULT '',
  parent_email text NOT NULL DEFAULT '',
  reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bill_id, student_id)
);

CREATE TABLE school_fee_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES school_fee_items(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reference text NOT NULL UNIQUE,
  method text NOT NULL CHECK (method IN ('online', 'cash')),
  amount bigint NOT NULL,
  fee bigint NOT NULL DEFAULT 0,
  payer_name text NOT NULL,
  payer_email text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_fee_payments_item ON school_fee_payments (item_id);
CREATE INDEX school_fee_payments_pending ON school_fee_payments (created_at) WHERE status = 'pending';

-- Business reminders (lib/reminders.js): dates a business must not miss, emailed ahead of time. Free.
CREATE TABLE customer_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  due_date date NOT NULL,
  repeat text NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'monthly', 'quarterly', 'yearly')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_reminders_customer ON customer_reminders (customer_id, due_date);

-- Shop assistant (lib/shop-assistant.js): a seller's chat page that answers buyers and takes payment through a
-- payment link of its own.
CREATE TABLE shop_assistants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES payment_links(id) ON DELETE CASCADE,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  about text NOT NULL DEFAULT '',
  products jsonb NOT NULL DEFAULT '[]',  -- [{name, price (kobo), note}]
  whatsapp text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop_assistant_usage (
  assistant_id uuid NOT NULL REFERENCES shop_assistants(id) ON DELETE CASCADE,
  day date NOT NULL,
  messages integer NOT NULL DEFAULT 0,
  PRIMARY KEY (assistant_id, day)
);

INSERT INTO settings (key, value) VALUES
  ('school_fees', '{"on_sale": false, "fee_pct": 2, "fee_min_kobo": 10000, "fee_cap_kobo": 0}'),
  ('shop_assistant', '{"on_sale": false, "daily_cap": 100}')
ON CONFLICT (key) DO NOTHING;
