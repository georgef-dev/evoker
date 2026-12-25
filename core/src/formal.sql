-- The formal models there are, and what came of Evoker's last check of each.
CREATE TABLE formal_models (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Where it is: evoker, repository:3 for what is in place there, or work:7 for what is still made.
    place      TEXT NOT NULL,
    name       TEXT NOT NULL,
    repository INTEGER REFERENCES repositories(id),
    work       INTEGER REFERENCES work(id),
    rule       TEXT,
    -- Of its three files. Another hash is another model.
    hash       TEXT NOT NULL,
    -- WAITING, CHECKING, HOLDS, FAILS, or UNABLE when it could not be checked here.
    state      TEXT NOT NULL,
    states     INTEGER,
    seconds    INTEGER,
    found      TEXT,
    checked_at TEXT,
    UNIQUE (place, name)
);
