-- Concept series: concepts of one class read in a set order, like a short course. A concept may be in several
-- series. Students read a series from its first concept on, with previous and next, and mark what they have read.
-- Series travel to the app in the change feed like concepts; what a user has read stays where it was marked.

CREATE TABLE IF NOT EXISTS concept_series (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT,
    class_id INTEGER NOT NULL REFERENCES class(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000',
    UNIQUE (class_id, title)
) STRICT;

-- The series' concepts, by position from 1.
CREATE TABLE IF NOT EXISTS concept_series_item (
    series_id INTEGER NOT NULL REFERENCES concept_series(id) ON DELETE CASCADE,
    concept_id INTEGER NOT NULL REFERENCES concept(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 1),
    PRIMARY KEY (series_id, concept_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS ix_concept_series_item_concept ON concept_series_item(concept_id, series_id);

-- A series holds concepts of its own class.
CREATE TRIGGER IF NOT EXISTS trg_concept_series_class_insert BEFORE INSERT ON concept_series_item
WHEN (SELECT class_id FROM concept WHERE id = NEW.concept_id) IS NOT (SELECT class_id FROM concept_series WHERE id = NEW.series_id)
BEGIN
    SELECT RAISE(ABORT, 'concept series: concept outside the series'' class');
END;
CREATE TRIGGER IF NOT EXISTS trg_concept_series_class_move BEFORE UPDATE OF class_id ON concept_series
WHEN EXISTS (SELECT 1 FROM concept_series_item AS i JOIN concept AS c ON c.id = i.concept_id
             WHERE i.series_id = NEW.id AND c.class_id <> NEW.class_id)
BEGIN
    SELECT RAISE(ABORT, 'concept series: concept outside the series'' class');
END;
CREATE TRIGGER IF NOT EXISTS trg_concept_series_concept_move BEFORE UPDATE OF class_id ON concept
WHEN EXISTS (SELECT 1 FROM concept_series_item AS i JOIN concept_series AS s ON s.id = i.series_id
             WHERE i.concept_id = NEW.id AND s.class_id <> NEW.class_id)
BEGIN
    SELECT RAISE(ABORT, 'concept series: concept outside the series'' class');
END;

-- What each user has read. Not in the feed: the app keeps its own.
CREATE TABLE IF NOT EXISTS concept_read (
    user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    concept_id INTEGER NOT NULL REFERENCES concept(id) ON DELETE CASCADE,
    read_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, concept_id)
) STRICT, WITHOUT ROWID;

-- The change feed learns the new table; as in 0014 the table is rebuilt for its CHECK.
CREATE TABLE sync_change_new (
    table_name TEXT NOT NULL CHECK (table_name IN
        ('class', 'subject', 'chapter', 'topic', 'subject_topic', 'exam_origin', 'question', 'concept', 'concept_series')),
    row_id INTEGER NOT NULL,
    seq INTEGER NOT NULL UNIQUE,
    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (table_name, row_id)
) STRICT;
INSERT INTO sync_change_new (table_name, row_id, seq, op, changed_at)
SELECT table_name, row_id, seq, op, changed_at FROM sync_change;
DROP TABLE sync_change;
PRAGMA legacy_alter_table = ON;
ALTER TABLE sync_change_new RENAME TO sync_change;
PRAGMA legacy_alter_table = OFF;

CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_insert AFTER INSERT ON concept_series BEGIN
    UPDATE concept_series SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept_series', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_update AFTER UPDATE ON concept_series BEGIN
    UPDATE concept_series SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept_series', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_delete AFTER DELETE ON concept_series BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept_series', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

-- A series' items travel with it, so a change to them marks the series as changed.
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_item_insert AFTER INSERT ON concept_series_item BEGIN
    UPDATE concept_series SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.series_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_item_update AFTER UPDATE ON concept_series_item BEGIN
    UPDATE concept_series SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.series_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_series_item_delete AFTER DELETE ON concept_series_item BEGIN
    UPDATE concept_series SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.series_id;
END;
