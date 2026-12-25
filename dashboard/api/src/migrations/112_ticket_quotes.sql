-- Quotations on support tickets (lib/quotes.js): the team prices a job asked for in a ticket; the customer sees
-- "Quotation sent — awaiting payment", accepts and pays from their wallet (or declines); the team then moves it to
-- in progress and completed. Cancelling after payment puts the money back in the wallet. Additive only.
CREATE TABLE IF NOT EXISTS ticket_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  title text NOT NULL,
  items jsonb NOT NULL DEFAULT '[]',
  total bigint NOT NULL CHECK (total > 0),
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'paid', 'in_progress', 'completed', 'declined', 'cancelled')),
  valid_until timestamptz NOT NULL,
  created_by text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS ticket_quotes_ticket ON ticket_quotes (ticket_id, created_at);
CREATE INDEX IF NOT EXISTS ticket_quotes_customer ON ticket_quotes (customer_id, created_at DESC);
