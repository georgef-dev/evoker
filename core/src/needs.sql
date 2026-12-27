-- What add-ons say waits for the person. Questions, changes and repositories are found where they are.
CREATE TABLE needs (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    add_on TEXT NOT NULL,
    -- What the add-on calls it. The same name is the same thing, however its words change.
    key    TEXT NOT NULL,
    title  TEXT NOT NULL,
    text   TEXT NOT NULL,
    open   TEXT NOT NULL,
    -- What the button says that leads there.
    does   TEXT NOT NULL,
    -- Whether devices are told.
    tell   INTEGER NOT NULL,
    since  TEXT NOT NULL,
    UNIQUE (add_on, key)
);
-- How much the change touches: files, added, removed.
ALTER TABLE work ADD COLUMN changed TEXT;
-- Since when it could not be compared with the one elsewhere.
ALTER TABLE remotes ADD COLUMN failing TEXT;
