-- What goes on in add-ons, as the person sees it at home: a project, a trip, a song. How it stands is found
-- in the work about it, and is not kept.
CREATE TABLE going (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    add_on TEXT NOT NULL,
    -- What the add-on calls it. The same name is the same thing, however its words change.
    key    TEXT NOT NULL,
    title  TEXT NOT NULL,
    text   TEXT NOT NULL,
    open   TEXT NOT NULL,
    -- How far it is: so many done, of so many. Nothing when nobody can tell.
    done   INTEGER,
    total  INTEGER,
    -- The things of the add-on whose work belongs to it: [["notes_Note", 3]].
    about  TEXT NOT NULL,
    -- Whether something of it is on the add-on's list of what waits for the person.
    needs  INTEGER NOT NULL,
    since  TEXT NOT NULL,
    UNIQUE (add_on, key)
);
