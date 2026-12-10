-- Change tracking for the Android app's local database.
--
-- Every question-bank row gets updated_at, set by triggers whenever it is inserted or changed.
-- sync_change is a compacted change feed: one row per changed (table, row), holding the latest
-- seq at which it changed and whether it now exists ('upsert') or was deleted ('delete').
-- An app remembers the highest seq it has applied and asks for changes after it, so it only
-- downloads what changed. seq is a plain counter, so rows changed in the same millisecond, or
-- deletions, are never missed. D1 runs statements one at a time, so max(seq) + 1 is safe.
--
-- A question's tags, subject topics and sources travel with the question: a change to any of
-- those link rows marks the question itself as changed.

CREATE TABLE IF NOT EXISTS sync_change (
    table_name TEXT NOT NULL CHECK (table_name IN
        ('class', 'subject', 'chapter', 'topic', 'subject_topic', 'exam_origin', 'question')),
    row_id INTEGER NOT NULL,
    seq INTEGER NOT NULL UNIQUE,
    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    changed_at TEXT NOT NULL,
    PRIMARY KEY (table_name, row_id)
) STRICT;

-- 1970 is a placeholder that the UPDATE right after each ALTER replaces; ALTER TABLE cannot use
-- a non-constant default, so new rows get their time from the insert triggers below.
ALTER TABLE class ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE subject ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE chapter ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE topic ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE subject_topic ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE exam_origin ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';
ALTER TABLE question ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000';

UPDATE class SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE subject SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE chapter SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE subject_topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE exam_origin SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');
UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now');

-- Existing rows start the feed, parents before children, so an app starting from seq 0 gets everything.
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'class', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM class;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'subject', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM subject;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'chapter', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM chapter;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'topic', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM topic;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'subject_topic', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM subject_topic;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'exam_origin', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM exam_origin;
INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
SELECT 'question', id, (SELECT coalesce(max(seq), 0) FROM sync_change) + row_number() OVER (ORDER BY id), 'upsert', updated_at FROM question;

-- Triggers for each synced table: stamp updated_at and record the change.
-- The UPDATE trigger stamps updated_at only when the statement did not set it itself, so it never loops.

CREATE TRIGGER IF NOT EXISTS trg_sync_class_insert AFTER INSERT ON class BEGIN
    UPDATE class SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('class', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_class_update AFTER UPDATE ON class BEGIN
    UPDATE class SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('class', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_class_delete AFTER DELETE ON class BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('class', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_subject_insert AFTER INSERT ON subject BEGIN
    UPDATE subject SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_subject_update AFTER UPDATE ON subject BEGIN
    UPDATE subject SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_subject_delete AFTER DELETE ON subject BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_chapter_insert AFTER INSERT ON chapter BEGIN
    UPDATE chapter SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('chapter', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_chapter_update AFTER UPDATE ON chapter BEGIN
    UPDATE chapter SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('chapter', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_chapter_delete AFTER DELETE ON chapter BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('chapter', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_topic_insert AFTER INSERT ON topic BEGIN
    UPDATE topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('topic', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_topic_update AFTER UPDATE ON topic BEGIN
    UPDATE topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('topic', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_topic_delete AFTER DELETE ON topic BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('topic', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_subject_topic_insert AFTER INSERT ON subject_topic BEGIN
    UPDATE subject_topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject_topic', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_subject_topic_update AFTER UPDATE ON subject_topic BEGIN
    UPDATE subject_topic SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject_topic', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_subject_topic_delete AFTER DELETE ON subject_topic BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('subject_topic', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_exam_origin_insert AFTER INSERT ON exam_origin BEGIN
    UPDATE exam_origin SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('exam_origin', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_exam_origin_update AFTER UPDATE ON exam_origin BEGIN
    UPDATE exam_origin SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('exam_origin', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_exam_origin_delete AFTER DELETE ON exam_origin BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('exam_origin', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

CREATE TRIGGER IF NOT EXISTS trg_sync_question_insert AFTER INSERT ON question BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('question', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_update AFTER UPDATE ON question BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('question', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_delete AFTER DELETE ON question BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('question', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

-- Link rows mark their question as changed. Stamping question.updated_at fires the question's
-- update trigger, which records the change.

CREATE TRIGGER IF NOT EXISTS trg_sync_question_topic_insert AFTER INSERT ON question_topic BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_topic_delete AFTER DELETE ON question_topic BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_subject_topic_insert AFTER INSERT ON question_subject_topic BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_subject_topic_delete AFTER DELETE ON question_subject_topic BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_exam_origin_insert AFTER INSERT ON question_exam_origin BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_exam_origin_update AFTER UPDATE ON question_exam_origin BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.question_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_question_exam_origin_delete AFTER DELETE ON question_exam_origin BEGIN
    UPDATE question SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.question_id;
END;
