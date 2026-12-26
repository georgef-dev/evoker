-- The earlier work this carries on.
ALTER TABLE work ADD COLUMN continues INTEGER REFERENCES work(id);
-- The first work of such a line. All of the line have its folder and what its agent has in mind.
ALTER TABLE work ADD COLUMN home INTEGER REFERENCES work(id);
CREATE INDEX work_by_home ON work(home) WHERE home IS NOT NULL;
-- How much its agent had in mind when a turn ended, in tokens. Nothing when that is not known.
ALTER TABLE turns ADD COLUMN context INTEGER;
-- What those who review work about a thing are told to look at too.
ALTER TABLE rules ADD COLUMN look_at TEXT;
