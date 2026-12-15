-- "Connect X": one row for each connect attempt that is waiting for X to send the admin back (valid 10 minutes, used once).
CREATE TABLE marketing_oauth (
  state text PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  verifier_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
