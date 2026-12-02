-- More than one address for a hosting website: after "Change your free address", the old name keeps working as an alias
-- (the router sends it to the same website; nginx lists it in server_name).
ALTER TABLE hosting_sites ADD COLUMN aliases text[] NOT NULL DEFAULT '{}';
