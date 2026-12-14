-- Royal Office: files a signed-in customer chose to keep in their account (portal/office.js).
CREATE TABLE office_files (
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  file_id text NOT NULL,
  type text NOT NULL CHECK (type IN ('doc', 'sheet', 'slides')),
  title text NOT NULL DEFAULT '',
  data jsonb NOT NULL,
  size integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  share_token text UNIQUE,  -- anyone holding it can read this file; NULL = private
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, file_id)
);
