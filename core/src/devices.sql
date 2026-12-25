-- Which device a sign-in is on, and when it was last here.
ALTER TABLE sign_ins ADD COLUMN device TEXT;
ALTER TABLE sign_ins ADD COLUMN seen_at INTEGER;
