-- Connect X sends the admin back to the address they started from (admin. or cloud.), not a fixed one.
ALTER TABLE marketing_oauth ADD COLUMN return_to text;
