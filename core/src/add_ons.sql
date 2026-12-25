CREATE TABLE add_ons (
    name       TEXT PRIMARY KEY,
    repository INTEGER NOT NULL REFERENCES repositories(id),
    version    TEXT NOT NULL,
    manifest   TEXT NOT NULL,
    -- In the address of its files. Its frames have no sign-in to show.
    secret     TEXT NOT NULL,
    is_on      INTEGER NOT NULL DEFAULT 1,
    -- The last event its program was told of, or had nothing to do with.
    seen       INTEGER NOT NULL,
    -- Runs in a row of its program that broke, and why the last did.
    broke      INTEGER NOT NULL DEFAULT 0,
    why        TEXT
);
CREATE TABLE timers (
    add_on TEXT NOT NULL,
    name   TEXT NOT NULL,
    at     TEXT NOT NULL,
    PRIMARY KEY (add_on, name)
);
CREATE TABLE rules (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    add_on      TEXT NOT NULL,
    type        TEXT NOT NULL,
    thing       INTEGER NOT NULL,
    limit_cents INTEGER,
    at_once     INTEGER,
    UNIQUE (add_on, type, thing)
);
CREATE INDEX work_by_about ON work(about_type, about);
-- What starts work can name it, so that saying it again starts nothing twice.
ALTER TABLE work ADD COLUMN once TEXT;
CREATE UNIQUE INDEX work_once ON work(by, once) WHERE once IS NOT NULL;
