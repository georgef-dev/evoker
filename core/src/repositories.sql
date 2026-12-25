-- A repository is known by whose it is and its name, not by its name alone. One that is only here is in one of
-- Evoker's own places, core or addons. One that is elsewhere has the owner and the name it has there.
CREATE TABLE repositories_new (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner      TEXT NOT NULL,
    name       TEXT NOT NULL,
    -- Whether it is only here.
    inside     INTEGER NOT NULL,
    about      TEXT NOT NULL,
    created_at TEXT NOT NULL
);
INSERT INTO repositories_new (id, owner, name, inside, about, created_at)
SELECT r.id,
       CASE WHEN r.id IN (SELECT repository FROM add_ons) THEN 'addons' ELSE 'core' END,
       r.name, 1, r.about, r.created_at
  FROM repositories r;
-- https://github.com/who/what: who is what is between the third and the fourth stroke.
WITH there AS (SELECT repository, replace(url, 'https://', '') AS url FROM remotes),
     path AS (SELECT repository, url, substr(url, instr(url, '/') + 1) AS rest FROM there)
UPDATE repositories_new
   SET inside = 0,
       owner = (SELECT iif(instr(rest, '/') > 1, substr(rest, 1, instr(rest, '/') - 1),
                            substr(url, 1, instr(url, '/') - 1))
                  FROM path WHERE repository = id)
 WHERE id IN (SELECT repository FROM remotes);
DROP TABLE repositories;
ALTER TABLE repositories_new RENAME TO repositories;
CREATE UNIQUE INDEX repositories_inside ON repositories (owner, name) WHERE inside;
