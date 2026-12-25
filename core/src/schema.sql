CREATE TABLE events (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    at   TEXT NOT NULL,
    by   TEXT NOT NULL,
    what TEXT NOT NULL,
    type TEXT NOT NULL,
    thing INTEGER NOT NULL
);
CREATE TABLE agents (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT NOT NULL UNIQUE,
    runtime TEXT NOT NULL,
    model   TEXT NOT NULL,
    effort  TEXT,
    at_once INTEGER NOT NULL CHECK (at_once > 0)
);
CREATE TABLE repositories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    about      TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE work (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ask         TEXT NOT NULL,
    state       TEXT NOT NULL,
    may         TEXT NOT NULL,
    by          TEXT NOT NULL,
    agent       INTEGER REFERENCES agents(id),
    repository  INTEGER REFERENCES repositories(id),
    about_type  TEXT,
    about       INTEGER,
    part_of     INTEGER REFERENCES work(id),
    limit_cents INTEGER NOT NULL CHECK (limit_cents > 0),
    spent_cents INTEGER NOT NULL DEFAULT 0,
    answer      TEXT,
    created_at  TEXT NOT NULL,
    started_at  TEXT,
    ended_at    TEXT
);
CREATE INDEX work_by_part ON work(part_of);
CREATE INDEX work_by_repository ON work(repository);
CREATE INDEX work_by_caller ON work(by);
CREATE TABLE messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    by         TEXT NOT NULL,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL
);
-- What add-ons store. One count of ids for all of them, and none is used twice.
CREATE TABLE rows (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    type  TEXT NOT NULL,
    value TEXT NOT NULL CHECK (json_valid(value))
);
CREATE INDEX rows_by_type ON rows(type, id);
