-- Other ways to sign in than a link. What is kept of either is of no use to whoever reads it.
CREATE TABLE passwords (
    person INTEGER PRIMARY KEY REFERENCES people(id),
    salt   TEXT NOT NULL,
    hash   TEXT NOT NULL,
    rounds INTEGER NOT NULL
);
CREATE TABLE passkeys (
    id      TEXT PRIMARY KEY,
    person  INTEGER NOT NULL REFERENCES people(id),
    -- Only the half that is public. The device keeps the other.
    key     TEXT NOT NULL,
    alg     INTEGER NOT NULL,
    -- The address it was made at, and works at.
    origin  TEXT NOT NULL,
    title   TEXT NOT NULL,
    made_at INTEGER NOT NULL
);
