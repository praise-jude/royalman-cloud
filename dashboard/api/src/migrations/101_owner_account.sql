-- Owner account: the business owner's own customer account gets everything sold on the website free
-- Orders are created at no charge and delivered at once (wallet top-ups still cost money, as they are real money)
ALTER TABLE customers ADD COLUMN IF NOT EXISTS owner_free boolean NOT NULL DEFAULT false;
UPDATE customers SET owner_free = true WHERE lower(email) = 'judeominiewah@gmail.com';
