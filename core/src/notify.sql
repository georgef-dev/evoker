-- Where a device a person is signed in on gets notifications, and of what.
CREATE TABLE pushes (
    sign_in  TEXT PRIMARY KEY REFERENCES sign_ins(hash) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    key      TEXT NOT NULL,
    auth     TEXT NOT NULL,
    kinds    TEXT NOT NULL
);
-- What add-ons wanted the person to know.
CREATE TABLE notices (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    add_on TEXT NOT NULL,
    title  TEXT NOT NULL,
    text   TEXT NOT NULL,
    open   TEXT NOT NULL,
    at     TEXT NOT NULL
);
