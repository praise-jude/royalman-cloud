-- A picture for each website for sale (the owner uploads it in Admin → API services → Website marketplace).
ALTER TABLE site_listings ADD COLUMN image bytea;
ALTER TABLE site_listings ADD COLUMN image_type text;
ALTER TABLE site_listings ADD COLUMN image_at timestamptz;
