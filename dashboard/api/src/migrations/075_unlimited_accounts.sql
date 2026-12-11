-- Accounts the owner has made unlimited in the Website Doctor (their own).
ALTER TABLE customers ADD COLUMN unlimited boolean NOT NULL DEFAULT false;
