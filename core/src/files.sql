-- What a person gave in the chat. The content is in the folder `files`, by id.
CREATE TABLE files (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    by         TEXT NOT NULL,
    -- None until it is sent.
    message    INTEGER REFERENCES messages(id),
    created_at TEXT NOT NULL
);
CREATE INDEX files_by_message ON files(message);
-- Which of them the agent of some work gets.
CREATE TABLE work_files (
    work INTEGER NOT NULL REFERENCES work(id),
    file INTEGER NOT NULL REFERENCES files(id),
    PRIMARY KEY (work, file)
);
