-- The most a person lets an add-on spend within 24 hours. Nothing says there is no such limit.
ALTER TABLE add_ons ADD COLUMN day_cents INTEGER;
