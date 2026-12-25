-- Website chatbot plans: the chat bubble on a business's own website is free for 300 messages a month with a
-- "Powered by Royalman Cloud" line; Chatbot Pro (₦5,000/month, ₦50,000/year) lifts the monthly limit, allows 1,000
-- replies a day and removes the line. The shop's own Royalman page keeps the daily limit it always had.
INSERT INTO dev_products (id, name, description, price_monthly, price_annual, limits, on_sale, sort) VALUES
  ('chatbot_pro', 'Chatbot Pro', 'Your AI chatbot on your own website without limits: unlimited website chats (fair use), up to 1,000 replies a day and no "Powered by Royalman Cloud" line.',
   500000, 5000000, '{"websiteMonthly": 1000000, "dailyCap": 1000, "badge": false}', true, 40)
ON CONFLICT (id) DO NOTHING;
ALTER TABLE shop_assistant_usage ADD COLUMN IF NOT EXISTS website integer NOT NULL DEFAULT 0;
ALTER TABLE shop_assistants ADD COLUMN IF NOT EXISTS limit_told text;
