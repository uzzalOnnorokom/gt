-- Concepts: short lessons that explain an idea, placed like questions (a class, optionally a subject and a
-- chapter, and any tags) and linked to the questions that test them. Everyone signed in may read the
-- concepts of their classes and practise with the linked questions; the Concept menu (allowed_email_menu)
-- edits them. Names are unique within a class.

CREATE TABLE IF NOT EXISTS concept (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    body TEXT NOT NULL CHECK (length(trim(body)) > 0),
    class_id INTEGER NOT NULL REFERENCES class(id),
    subject_id INTEGER REFERENCES subject(id),
    chapter_id INTEGER REFERENCES chapter(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT '1970-01-01 00:00:00.000',
    CHECK (chapter_id IS NULL OR subject_id IS NOT NULL),
    UNIQUE (class_id, title)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_concept_placement ON concept(class_id, subject_id, chapter_id);

-- Tags, as on questions.
CREATE TABLE IF NOT EXISTS concept_topic (
    concept_id INTEGER NOT NULL REFERENCES concept(id) ON DELETE CASCADE,
    topic_id INTEGER NOT NULL REFERENCES topic(id),
    PRIMARY KEY (concept_id, topic_id)
) STRICT, WITHOUT ROWID;

-- The questions that test a concept. A question may belong to several concepts.
CREATE TABLE IF NOT EXISTS concept_question (
    concept_id INTEGER NOT NULL REFERENCES concept(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES question(id),
    PRIMARY KEY (concept_id, question_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS ix_concept_question_question ON concept_question(question_id, concept_id);

-- The subject must be in the concept's class and the chapter in its subject, as for questions.
CREATE TRIGGER IF NOT EXISTS trg_concept_placement_insert BEFORE INSERT ON concept
WHEN (NEW.subject_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id))
  OR (NEW.chapter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id = NEW.subject_id))
BEGIN
    SELECT RAISE(ABORT, 'concept placement: subject outside the concept''s class or chapter outside its subject');
END;
CREATE TRIGGER IF NOT EXISTS trg_concept_placement_update BEFORE UPDATE OF class_id, subject_id, chapter_id ON concept
WHEN (NEW.subject_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id))
  OR (NEW.chapter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id = NEW.subject_id))
BEGIN
    SELECT RAISE(ABORT, 'concept placement: subject outside the concept''s class or chapter outside its subject');
END;

-- The change feed (migration 0009) learns the new table. Its CHECK lists the tables, and SQLite cannot change
-- a CHECK, so the table is rebuilt. Legacy renaming leaves the other tables' triggers, which write to
-- sync_change by name, pointing at the new table.
CREATE TABLE sync_change_new (
    table_name TEXT NOT NULL CHECK (table_name IN
        ('class', 'subject', 'chapter', 'topic', 'subject_topic', 'exam_origin', 'question', 'concept')),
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

CREATE TRIGGER IF NOT EXISTS trg_sync_concept_insert AFTER INSERT ON concept BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_update AFTER UPDATE ON concept BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.id AND NEW.updated_at IS OLD.updated_at;
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept', NEW.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'upsert', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_delete AFTER DELETE ON concept BEGIN
    INSERT INTO sync_change (table_name, row_id, seq, op, changed_at)
    VALUES ('concept', OLD.id, (SELECT coalesce(max(seq), 0) + 1 FROM sync_change), 'delete', strftime('%Y-%m-%d %H:%M:%f', 'now'))
    ON CONFLICT (table_name, row_id) DO UPDATE SET seq = excluded.seq, op = excluded.op, changed_at = excluded.changed_at;
END;

-- A concept's tags and questions travel with it, so a change to them marks the concept as changed.
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_topic_insert AFTER INSERT ON concept_topic BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.concept_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_topic_delete AFTER DELETE ON concept_topic BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.concept_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_question_insert AFTER INSERT ON concept_question BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = NEW.concept_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_sync_concept_question_delete AFTER DELETE ON concept_question BEGIN
    UPDATE concept SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = OLD.concept_id;
END;

-- The Concept menu joins the question bank menus an admin may give (migration 0013), so that CHECK grows too.
CREATE TABLE allowed_email_menu_new (
    email TEXT NOT NULL REFERENCES allowed_email(email) ON DELETE CASCADE,
    menu TEXT NOT NULL CHECK (menu IN ('questions', 'classes', 'subjects', 'subject-topics', 'topics', 'sources', 'add', 'concepts')),
    PRIMARY KEY (email, menu)
) STRICT, WITHOUT ROWID;
INSERT INTO allowed_email_menu_new (email, menu) SELECT email, menu FROM allowed_email_menu;
DROP TABLE allowed_email_menu;
ALTER TABLE allowed_email_menu_new RENAME TO allowed_email_menu;
