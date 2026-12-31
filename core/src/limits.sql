-- What all work on one thing of an add-on may cost, however many pieces it has. Work names the thing that pays for it.
CREATE TABLE limits (
    type         TEXT NOT NULL,
    thing        INTEGER NOT NULL,
    -- Nothing is no limit.
    limit_cents  INTEGER,
    -- What was spent on it that no work here tells of.
    before_cents INTEGER NOT NULL DEFAULT 0,
    -- Work up to this one is of an earlier time, and does not count.
    counted      INTEGER NOT NULL DEFAULT 0,
    -- Whether the person chose it. Then what one piece of work may cost does not hold as well.
    chosen       INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (type, thing)
);
ALTER TABLE work ADD COLUMN paid_type TEXT;
ALTER TABLE work ADD COLUMN paid INTEGER;
CREATE INDEX work_by_paid ON work(paid_type, paid) WHERE paid IS NOT NULL;
-- Whose limit was reached: the number of work, or 0 for what pays for it. Before, it was always that of its own work.
ALTER TABLE questions ADD COLUMN pays INTEGER;
