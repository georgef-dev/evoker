-- What offers models: a program that runs agents, and how it signs in. Without a key it is as it is on
-- this computer.
CREATE TABLE connectors (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT NOT NULL UNIQUE,
    runtime TEXT NOT NULL,
    -- Whose key it is, for a program that knows several services.
    service TEXT,
    -- Where the service is, when it is one of the person's own.
    url     TEXT,
    key     TEXT
);
INSERT INTO connectors (name, runtime) VALUES ('Claude Code', 'claude'), ('Codex', 'codex');
-- Only of a retired agent it may be gone. `runtime` of an agent is always its connector's.
ALTER TABLE agents ADD COLUMN connector INTEGER REFERENCES connectors (id) ON DELETE SET NULL;
UPDATE agents SET connector = (SELECT id FROM connectors c WHERE c.runtime = agents.runtime);
UPDATE settings SET name = 'allowance.seen.' || (SELECT id FROM connectors WHERE runtime = 'claude')
 WHERE name = 'allowance.seen.claude';
