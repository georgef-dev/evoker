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
    at_once INTEGER NOT NULL CHECK (at_once > 0),
    -- Answers in the chat. One does.
    leads   INTEGER NOT NULL DEFAULT 0,
    -- Its account is at its limit until then, in seconds since 1970.
    paused_until INTEGER,
    retired INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE repositories (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE,
    about      TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE work (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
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
    -- Its agent ended its turn, and goes on when its parts have ended.
    on_parts    INTEGER NOT NULL DEFAULT 0,
    -- The runtime's own session, which the next turn continues.
    session     TEXT,
    -- Turns in a row that broke.
    broke       INTEGER NOT NULL DEFAULT 0,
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
-- One turn of an agent: for work, or, without, an answer in the chat.
CREATE TABLE turns (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    work        INTEGER REFERENCES work(id),
    agent       INTEGER NOT NULL REFERENCES agents(id),
    -- The last message an answer in the chat was given.
    message     INTEGER,
    spent_cents INTEGER NOT NULL DEFAULT 0,
    -- What the runtime says its whole session has cost by the end of this turn.
    session_cents INTEGER,
    session     TEXT,
    how         TEXT,
    started_at  TEXT NOT NULL,
    ended_at    TEXT
);
CREATE INDEX turns_by_work ON turns(work);
CREATE TABLE questions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    work       INTEGER REFERENCES work(id),
    by         TEXT NOT NULL,
    text       TEXT NOT NULL,
    choices    TEXT NOT NULL DEFAULT '[]',
    -- What a yes does. None is a plain question.
    does       TEXT,
    answer     TEXT,
    created_at TEXT NOT NULL,
    answered_at TEXT
);
CREATE TABLE proof (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    work     INTEGER NOT NULL REFERENCES work(id),
    claim    TEXT NOT NULL,
    how      TEXT NOT NULL,
    held     INTEGER,
    evidence TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX proof_by_work ON proof(work);
CREATE TABLE artifacts (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    work  INTEGER NOT NULL REFERENCES work(id),
    name  TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX artifacts_by_work ON artifacts(work);
CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
-- What add-ons store. One count of ids for all of them, and none is used twice.
CREATE TABLE rows (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    type  TEXT NOT NULL,
    value TEXT NOT NULL CHECK (json_valid(value))
);
CREATE INDEX rows_by_type ON rows(type, id);
CREATE TABLE people (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
CREATE TABLE sign_ins (
    hash   TEXT PRIMARY KEY,
    person INTEGER NOT NULL REFERENCES people(id),
    once   INTEGER NOT NULL,
    until  INTEGER NOT NULL
);
