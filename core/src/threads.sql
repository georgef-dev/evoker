-- A chat about one thing of an add-on, beside the page of that thing.
CREATE TABLE threads (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Whose it is, as in `work.by`.
    by         TEXT NOT NULL,
    about_type TEXT NOT NULL,
    about      INTEGER NOT NULL,
    title      TEXT NOT NULL,
    -- The page of the add-on that has it.
    page       TEXT NOT NULL,
    -- Who answers in it. Without, the lead of the chat does.
    agent      INTEGER REFERENCES agents(id),
    -- What whoever answers must know, by the add-on.
    knows      TEXT NOT NULL DEFAULT '',
    -- The last message of when it was opened. Those need no answer.
    begun      INTEGER NOT NULL DEFAULT 0,
    closed     INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (by, about_type, about)
);
-- Without a thread, it is the chat with Evoker's lead.
ALTER TABLE messages ADD COLUMN thread INTEGER REFERENCES threads(id);
-- What the person said in the chat, passed on into a thread word for word. Its files are those of the first.
ALTER TABLE messages ADD COLUMN copy_of INTEGER REFERENCES messages(id);
ALTER TABLE messages ADD COLUMN from_chat INTEGER NOT NULL DEFAULT 0;
-- What came of what the person said: [{ text, open }], where `open` is a page.
ALTER TABLE messages ADD COLUMN did TEXT NOT NULL DEFAULT '[]';
ALTER TABLE turns ADD COLUMN thread INTEGER REFERENCES threads(id);
ALTER TABLE turns ADD COLUMN did TEXT NOT NULL DEFAULT '[]';
ALTER TABLE work ADD COLUMN thread INTEGER REFERENCES threads(id);
-- Whether what it answers is said in its thread.
ALTER TABLE work ADD COLUMN says INTEGER NOT NULL DEFAULT 0;
ALTER TABLE questions ADD COLUMN thread INTEGER REFERENCES threads(id);
CREATE INDEX messages_by_thread ON messages(thread, id);
CREATE INDEX work_by_thread ON work(thread) WHERE thread IS NOT NULL;
CREATE INDEX questions_by_thread ON questions(thread) WHERE thread IS NOT NULL;
-- What an agent is told while it works.
CREATE TABLE told (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    work       INTEGER NOT NULL REFERENCES work(id),
    by         TEXT NOT NULL,
    text       TEXT NOT NULL,
    -- The turn in which it heard it.
    heard      INTEGER REFERENCES turns(id),
    created_at TEXT NOT NULL
);
CREATE INDEX told_by_work ON told(work);
