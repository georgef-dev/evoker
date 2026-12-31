-- There while the disk that Evoker is on has little room left.
CREATE TABLE disk (
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    since TEXT NOT NULL,
    -- How much is free, in words.
    text  TEXT NOT NULL,
    -- Whether so little is left that no new work begins.
    is_full INTEGER NOT NULL
);
