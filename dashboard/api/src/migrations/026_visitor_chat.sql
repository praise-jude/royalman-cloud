-- Website visitors who aren't signed in can chat too (the chat bubble on every page). A visitor's conversation has no
-- customer; it is found by visitor_key (sha256 of a random token kept in the visitor's browser). If they ask for a
-- person they leave a name and a WhatsApp number or email so the team can reach them.
ALTER TABLE chat_conversations ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE chat_conversations ADD COLUMN visitor_key text;
ALTER TABLE chat_conversations ADD COLUMN visitor_name text;
ALTER TABLE chat_conversations ADD COLUMN visitor_contact text;
ALTER TABLE chat_conversations ADD COLUMN visitor_page text;
ALTER TABLE chat_conversations ADD CONSTRAINT chat_conversations_who CHECK (customer_id IS NOT NULL OR visitor_key IS NOT NULL);
CREATE INDEX chat_conversations_visitor ON chat_conversations (visitor_key, created_at DESC) WHERE visitor_key IS NOT NULL;
