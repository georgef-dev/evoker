-- Where a repository is elsewhere too, and how changes get there.
CREATE TABLE remotes (
    repository INTEGER PRIMARY KEY REFERENCES repositories(id),
    url        TEXT NOT NULL,
    branch     TEXT NOT NULL,
    -- PULL_REQUEST, PUSH, or HERE: nothing is sent.
    sends      TEXT NOT NULL,
    fetched_at TEXT,
    error      TEXT
);
-- The branch its changes are on until they go in. None is the newest version itself.
ALTER TABLE work ADD COLUMN line TEXT;
-- What held work waits for: CHECK, REVIEW, PASSED, HOLD, LAND.
ALTER TABLE work ADD COLUMN stage TEXT;
-- What its agent is told next, why it was sent back.
ALTER TABLE work ADD COLUMN back TEXT;
-- How often it was sent back since a person last chose.
ALTER TABLE work ADD COLUMN rounds INTEGER NOT NULL DEFAULT 0;
-- The work this is a review of, and what came out.
ALTER TABLE work ADD COLUMN reviews INTEGER REFERENCES work(id);
ALTER TABLE work ADD COLUMN passes INTEGER;
-- The version that is checked, reviewed and goes in, and no later one.
ALTER TABLE work ADD COLUMN tip TEXT;
-- Where the change can be seen elsewhere, such as a pull request.
ALTER TABLE work ADD COLUMN link TEXT;
ALTER TABLE rules ADD COLUMN reviewers TEXT NOT NULL DEFAULT '[]';
ALTER TABLE rules ADD COLUMN needs TEXT NOT NULL DEFAULT '[]';
ALTER TABLE rules ADD COLUMN hold INTEGER NOT NULL DEFAULT 0;
