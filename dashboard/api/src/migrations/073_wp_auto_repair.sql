-- WordPress auto repair: a daily check, safe fixes by itself, and an email about what was done.
ALTER TABLE wp_sites ADD COLUMN auto boolean NOT NULL DEFAULT true;
-- files the owner put back: never moved or repaired by itself again
ALTER TABLE wp_sites ADD COLUMN keep jsonb NOT NULL DEFAULT '[]';
-- files needing a person that the owner has already been emailed about
ALTER TABLE wp_sites ADD COLUMN told jsonb NOT NULL DEFAULT '[]';
ALTER TABLE wp_commands ADD COLUMN auto boolean NOT NULL DEFAULT false;
