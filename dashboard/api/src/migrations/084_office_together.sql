-- Royal Office editing together: anyone signed in who holds this token can read and save this one file (portal/office.js).
ALTER TABLE office_files ADD COLUMN edit_token text UNIQUE;  -- NULL = only the owner
