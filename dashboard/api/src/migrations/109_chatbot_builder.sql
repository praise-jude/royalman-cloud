-- Chatbot builder (portal/shop-assistant.js): several chatbots per account (1 free, Chatbot Pro up to 5), each with
-- FAQs and documents (text) it answers from, lead capture (the visitor leaves a name and phone or email, the owner is
-- emailed) and saved conversations (kept 180 days) for the owner to read. Additive: the one-per-customer rule is
-- lifted, nothing is removed.
ALTER TABLE shop_assistants DROP CONSTRAINT IF EXISTS shop_assistants_customer_id_key;
CREATE INDEX IF NOT EXISTS shop_assistants_customer ON shop_assistants (customer_id, created_at);
-- faqs: [{q, a}]; docs: [{title, text}]
ALTER TABLE shop_assistants ADD COLUMN IF NOT EXISTS faqs jsonb NOT NULL DEFAULT '[]';
ALTER TABLE shop_assistants ADD COLUMN IF NOT EXISTS docs jsonb NOT NULL DEFAULT '[]';
ALTER TABLE shop_assistants ADD COLUMN IF NOT EXISTS collect_leads boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS shop_assistant_chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assistant_id uuid NOT NULL REFERENCES shop_assistants(id) ON DELETE CASCADE,
  chat_key text NOT NULL,                       -- made by the visitor's browser for this conversation
  place text NOT NULL DEFAULT 'page',
  messages jsonb NOT NULL DEFAULT '[]',         -- [{role, text, at}], the last 200
  turns integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assistant_id, chat_key)
);
CREATE INDEX IF NOT EXISTS shop_assistant_chats_recent ON shop_assistant_chats (assistant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS shop_assistant_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assistant_id uuid NOT NULL REFERENCES shop_assistants(id) ON DELETE CASCADE,
  chat_id uuid REFERENCES shop_assistant_chats(id) ON DELETE SET NULL,
  name text NOT NULL,
  phone text,
  email text,
  need text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shop_assistant_leads_recent ON shop_assistant_leads (assistant_id, created_at DESC);

UPDATE dev_products SET limits = limits || '{"bots": 5}', description = 'Your AI chatbot on your own website without limits: unlimited website chats (fair use), up to 1,000 replies a day, up to 5 chatbots and no "Powered by Royalman Cloud" line.'
  WHERE id = 'chatbot_pro' AND limits->'bots' IS NULL;
