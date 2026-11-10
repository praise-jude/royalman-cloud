-- Customer support chat: the AI assistant answers first; a customer (or the AI) can hand over to a person, who
-- replies from the admin dashboard's Live chat. status: ai → waiting (asked for a person) → human → closed.
CREATE TABLE chat_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES customers(id),
  status text NOT NULL DEFAULT 'ai' CHECK (status IN ('ai', 'waiting', 'human', 'closed')),
  handover_reason text,
  staff_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
CREATE INDEX chat_conversations_customer ON chat_conversations (customer_id, created_at DESC);
CREATE INDEX chat_conversations_open ON chat_conversations (status, updated_at DESC);

CREATE TABLE chat_messages (
  id bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('customer', 'ai', 'staff', 'system')),
  body text NOT NULL,
  author text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_conversation ON chat_messages (conversation_id, id);
