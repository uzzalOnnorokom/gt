-- Questions sit in a class (required), then optionally a subject of that class and a chapter of that subject.
-- Topic tags and source exams stay independent of classes.
CREATE TABLE IF NOT EXISTS class (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0
) STRICT;

-- A subject never moves to another class, nor a chapter to another subject.
CREATE TABLE IF NOT EXISTS subject (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES class(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (class_id, name)
) STRICT;

CREATE TABLE IF NOT EXISTS chapter (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subject(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (subject_id, name)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_subject_class ON subject(class_id, position);
CREATE INDEX IF NOT EXISTS ix_chapter_subject ON chapter(subject_id, position);

-- ALTER TABLE cannot add NOT NULL columns; triggers below require class_id instead.
ALTER TABLE question ADD COLUMN class_id INTEGER REFERENCES class(id);
ALTER TABLE question ADD COLUMN subject_id INTEGER REFERENCES subject(id);
ALTER TABLE question ADD COLUMN chapter_id INTEGER REFERENCES chapter(id);
CREATE INDEX IF NOT EXISTS ix_question_class ON question(class_id, subject_id);
CREATE INDEX IF NOT EXISTS ix_question_subject ON question(subject_id, chapter_id);
CREATE INDEX IF NOT EXISTS ix_question_chapter ON question(chapter_id);

ALTER TABLE exam ADD COLUMN class_id INTEGER REFERENCES class(id);

CREATE TABLE IF NOT EXISTS exam_subject_filter (
    exam_id INTEGER NOT NULL REFERENCES exam(id) ON DELETE CASCADE,
    subject_id INTEGER NOT NULL REFERENCES subject(id),
    PRIMARY KEY (exam_id, subject_id)
) STRICT;

CREATE TABLE IF NOT EXISTS exam_chapter_filter (
    exam_id INTEGER NOT NULL REFERENCES exam(id) ON DELETE CASCADE,
    chapter_id INTEGER NOT NULL REFERENCES chapter(id),
    PRIMARY KEY (exam_id, chapter_id)
) STRICT;

ALTER TABLE question_import ADD COLUMN default_class_id INTEGER REFERENCES class(id) ON DELETE SET NULL;
ALTER TABLE question_import ADD COLUMN default_subject_id INTEGER REFERENCES subject(id) ON DELETE SET NULL;

-- The bank so far holds Bangladesh government IT recruitment questions. Each question goes to
-- the subject most of its topic tags belong to; ties go to the subject listed first.
INSERT INTO class (name, position) VALUES ('Govt IT Exam', 1) ON CONFLICT (name) DO NOTHING;

INSERT INTO subject (class_id, name, position)
SELECT c.id, s.column1, s.column2
FROM class AS c,
     (VALUES ('Computer Networks', 1), ('Operating Systems', 2), ('Database Management Systems', 3),
             ('Programming and Data Structures', 4), ('Computer Architecture and Digital Logic', 5),
             ('Software Engineering', 6), ('Web Technologies', 7), ('Artificial Intelligence and Data', 8),
             ('Cloud Computing', 9), ('Cybersecurity', 10), ('Theory of Computation and Compilers', 11),
             ('Computer Fundamentals', 12), ('Mathematics', 13), ('English', 14), ('Bangla', 15),
             ('General Knowledge', 16)) AS s
WHERE c.name = 'Govt IT Exam'
ON CONFLICT (class_id, name) DO NOTHING;

UPDATE question SET class_id = (SELECT id FROM class WHERE name = 'Govt IT Exam') WHERE class_id IS NULL;
UPDATE exam SET class_id = (SELECT id FROM class WHERE name = 'Govt IT Exam') WHERE class_id IS NULL;

WITH topic_subject (slug, subject_name) AS (VALUES
    ('computer-network', 'Computer Networks'), ('data-communication', 'Computer Networks'),
    ('network-protocols', 'Computer Networks'), ('application-layer', 'Computer Networks'),
    ('data-link-layer', 'Computer Networks'), ('network-layer', 'Computer Networks'),
    ('physical-layer', 'Computer Networks'), ('presentation-layer', 'Computer Networks'),
    ('session-layer', 'Computer Networks'), ('transport-layer', 'Computer Networks'),
    ('transmission-media', 'Computer Networks'), ('wi-fi', 'Computer Networks'),
    ('ip-addressing-subnetting', 'Computer Networks'), ('routing-and-switching', 'Computer Networks'),
    ('network-topology', 'Computer Networks'),
    ('operating-systems', 'Operating Systems'), ('memory-management', 'Operating Systems'),
    ('cpu-scheduling', 'Operating Systems'), ('processes-and-threads', 'Operating Systems'),
    ('deadlock', 'Operating Systems'), ('virtual-memory', 'Operating Systems'),
    ('page-replacement', 'Operating Systems'), ('linux', 'Operating Systems'),
    ('linux-commands', 'Operating Systems'), ('linux-file-permissions', 'Operating Systems'),
    ('dbms', 'Database Management Systems'), ('sql', 'Database Management Systems'),
    ('database-normalization', 'Database Management Systems'), ('database-design', 'Database Management Systems'),
    ('database-transactions', 'Database Management Systems'), ('database-indexing', 'Database Management Systems'),
    ('programming', 'Programming and Data Structures'), ('oop', 'Programming and Data Structures'),
    ('data-structures-algorithms', 'Programming and Data Structures'),
    ('prefix-postfix', 'Programming and Data Structures'), ('binary-search-tree', 'Programming and Data Structures'),
    ('computer-architecture', 'Computer Architecture and Digital Logic'),
    ('digital-logic', 'Computer Architecture and Digital Logic'), ('electronics', 'Computer Architecture and Digital Logic'),
    ('cpu-organization', 'Computer Architecture and Digital Logic'),
    ('instruction-pipelining', 'Computer Architecture and Digital Logic'),
    ('memory-hierarchy', 'Computer Architecture and Digital Logic'), ('cache-memory', 'Computer Architecture and Digital Logic'),
    ('cache-replacement', 'Computer Architecture and Digital Logic'), ('raid', 'Computer Architecture and Digital Logic'),
    ('instruction-set-architecture', 'Computer Architecture and Digital Logic'),
    ('microprocessors', 'Computer Architecture and Digital Logic'), ('cpu-performance', 'Computer Architecture and Digital Logic'),
    ('software-engineering', 'Software Engineering'), ('software-testing', 'Software Engineering'),
    ('sdlc', 'Software Engineering'), ('software-design', 'Software Engineering'),
    ('requirements-engineering', 'Software Engineering'), ('software-project-management', 'Software Engineering'),
    ('agile-scrum', 'Software Engineering'),
    ('web-technologies', 'Web Technologies'), ('html', 'Web Technologies'), ('css', 'Web Technologies'),
    ('javascript', 'Web Technologies'), ('http', 'Web Technologies'), ('web-apis', 'Web Technologies'),
    ('server-side-web', 'Web Technologies'),
    ('ai-machine-learning', 'Artificial Intelligence and Data'), ('ai-foundations', 'Artificial Intelligence and Data'),
    ('machine-learning', 'Artificial Intelligence and Data'), ('deep-learning', 'Artificial Intelligence and Data'),
    ('natural-language-processing', 'Artificial Intelligence and Data'),
    ('reinforcement-learning', 'Artificial Intelligence and Data'), ('ai-search', 'Artificial Intelligence and Data'),
    ('generative-ai', 'Artificial Intelligence and Data'), ('data-engineering', 'Artificial Intelligence and Data'),
    ('cloud-and-virtualization', 'Cloud Computing'), ('cloud-service-models', 'Cloud Computing'),
    ('cloud-characteristics', 'Cloud Computing'), ('cloud-storage', 'Cloud Computing'),
    ('cybersecurity', 'Cybersecurity'),
    ('theory-of-computation', 'Theory of Computation and Compilers'), ('compiler-design', 'Theory of Computation and Compilers'),
    ('computing-fundamentals', 'Computer Fundamentals'), ('financial-technology', 'Computer Fundamentals'),
    ('mathematics', 'Mathematics'), ('arithmetic', 'Mathematics'), ('algebra', 'Mathematics'),
    ('geometry-and-mensuration', 'Mathematics'), ('percentages-and-interest', 'Mathematics'),
    ('work-and-rates', 'Mathematics'), ('discrete-mathematics', 'Mathematics'),
    ('english', 'English'), ('bangla', 'Bangla'), ('general-knowledge', 'General Knowledge'))
UPDATE question SET subject_id = (
    SELECT s.id
    FROM question_topic AS qt
    JOIN topic AS t ON t.id = qt.topic_id
    JOIN topic_subject AS m ON m.slug = t.slug
    JOIN subject AS s ON s.name = m.subject_name AND s.class_id = question.class_id
    WHERE qt.question_id = question.id
    GROUP BY s.id
    ORDER BY count(*) DESC, min(s.position)
    LIMIT 1)
WHERE subject_id IS NULL
  AND class_id = (SELECT id FROM class WHERE name = 'Govt IT Exam');

CREATE TRIGGER IF NOT EXISTS trg_question_placement_insert
BEFORE INSERT ON question
BEGIN
    SELECT RAISE(ABORT, 'a question needs a class') WHERE NEW.class_id IS NULL;
    SELECT RAISE(ABORT, 'the subject is not in the question''s class')
    WHERE NEW.subject_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id);
    SELECT RAISE(ABORT, 'the chapter is not in the question''s subject')
    WHERE NEW.chapter_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id IS NEW.subject_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_question_placement_update
BEFORE UPDATE OF class_id, subject_id, chapter_id ON question
BEGIN
    SELECT RAISE(ABORT, 'a question needs a class') WHERE NEW.class_id IS NULL;
    SELECT RAISE(ABORT, 'the subject is not in the question''s class')
    WHERE NEW.subject_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id);
    SELECT RAISE(ABORT, 'the chapter is not in the question''s subject')
    WHERE NEW.chapter_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id IS NEW.subject_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_exam_class
BEFORE INSERT ON exam
WHEN NEW.class_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'an exam needs a class');
END;

-- An exam draws only from its class; subject, chapter, topic and source filters each narrow it further.
DROP VIEW IF EXISTS exam_candidate_question;

CREATE VIEW exam_candidate_question AS
SELECT e.id AS exam_id, q.id AS question_id
FROM exam AS e
JOIN question AS q ON q.question_type = 'mcq' AND q.archived_at IS NULL AND q.class_id = e.class_id
WHERE (NOT EXISTS (SELECT 1 FROM exam_subject_filter AS f WHERE f.exam_id = e.id)
       OR q.subject_id IN (SELECT f.subject_id FROM exam_subject_filter AS f WHERE f.exam_id = e.id))
  AND (NOT EXISTS (SELECT 1 FROM exam_chapter_filter AS f WHERE f.exam_id = e.id)
       OR q.chapter_id IN (SELECT f.chapter_id FROM exam_chapter_filter AS f WHERE f.exam_id = e.id))
  AND (NOT EXISTS (SELECT 1 FROM exam_topic_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_topic_filter AS f
                  JOIN question_topic AS qt ON qt.topic_id = f.topic_id
                  WHERE f.exam_id = e.id AND qt.question_id = q.id))
  AND (NOT EXISTS (SELECT 1 FROM exam_source_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_source_filter AS f
                  JOIN question_exam_origin AS m ON m.exam_origin_id = f.exam_origin_id
                  WHERE f.exam_id = e.id AND m.question_id = q.id));
