-- Manage everything from Telegram (lib/telegram-bot.js), like WhatsApp but free and with no Meta approval. A customer
-- links it by tapping a t.me link with a one-time code; chat_id is then their private chat with our bot.
CREATE TABLE customer_telegram (
  customer_id     uuid PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  chat_id         bigint UNIQUE,
  username        text,
  link_code       text UNIQUE,
  link_expires_at timestamptz,
  linked_at       timestamptz,
  alerts          boolean NOT NULL DEFAULT true
);
-- When an alert also went to Telegram (once).
ALTER TABLE notifications ADD COLUMN telegram_at timestamptz;
