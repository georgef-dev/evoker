-- Models that Evoker checked and that hold, by their exact files, so that none is searched twice.
-- When Evoker changes what it takes to hold, a later file empties this.
CREATE TABLE held_models (
    name       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    states     INTEGER NOT NULL,
    seconds    INTEGER NOT NULL,
    checked_at TEXT NOT NULL,
    PRIMARY KEY (name, hash)
);
INSERT OR IGNORE INTO held_models
    SELECT name, hash, states, seconds, checked_at FROM formal_models
     WHERE state = 'HOLDS' AND states IS NOT NULL AND seconds IS NOT NULL AND checked_at IS NOT NULL
     ORDER BY checked_at DESC;
