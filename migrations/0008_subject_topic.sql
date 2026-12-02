-- Topics sit under a subject (and so a class), like chapters. They are separate from tags
-- (the `topic` table), which belong to no class. Two subjects may each have a topic of the same
-- name; within a subject names are unique. A question may have any number of topics, none
-- required, and every one must belong to the question's subject.
CREATE TABLE IF NOT EXISTS subject_topic (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subject(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (subject_id, name)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_subject_topic_subject ON subject_topic(subject_id, position);

CREATE TABLE IF NOT EXISTS question_subject_topic (
    question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
    subject_topic_id INTEGER NOT NULL REFERENCES subject_topic(id),
    PRIMARY KEY (question_id, subject_topic_id)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_question_subject_topic_topic ON question_subject_topic(subject_topic_id, question_id);

CREATE TRIGGER IF NOT EXISTS trg_question_subject_topic_insert
BEFORE INSERT ON question_subject_topic
BEGIN
    SELECT RAISE(ABORT, 'the topic is not in the question''s subject')
    WHERE NOT EXISTS (SELECT 1 FROM question AS q JOIN subject_topic AS t ON t.subject_id = q.subject_id
                      WHERE q.id = NEW.question_id AND t.id = NEW.subject_topic_id);
END;

-- A question moved to another subject (or to none) loses the topics of its old subject.
CREATE TRIGGER IF NOT EXISTS trg_question_subject_topic_move
AFTER UPDATE OF subject_id ON question
WHEN OLD.subject_id IS NOT NEW.subject_id
BEGIN
    DELETE FROM question_subject_topic
    WHERE question_id = NEW.id
      AND subject_topic_id NOT IN (SELECT id FROM subject_topic WHERE subject_id IS NEW.subject_id);
END;

-- Every Govt IT tag on a Govt IT Exam question becomes a topic of that question's subject.
-- A tag used in several subjects becomes a same-named topic in each. The tags stay as they are.
INSERT INTO subject_topic (subject_id, name, position)
SELECT subject_id, name, row_number() OVER (PARTITION BY subject_id ORDER BY name)
FROM (SELECT DISTINCT q.subject_id, t.name
      FROM question AS q
      JOIN class AS k ON k.id = q.class_id AND k.name = 'Govt IT Exam'
      JOIN question_topic AS qt ON qt.question_id = q.id
      JOIN topic AS t ON t.id = qt.topic_id AND t.category = 'govt_it'
      WHERE q.subject_id IS NOT NULL)
WHERE true
ON CONFLICT (subject_id, name) DO NOTHING;

INSERT INTO question_subject_topic (question_id, subject_topic_id)
SELECT DISTINCT q.id, st.id
FROM question AS q
JOIN class AS k ON k.id = q.class_id AND k.name = 'Govt IT Exam'
JOIN question_topic AS qt ON qt.question_id = q.id
JOIN topic AS t ON t.id = qt.topic_id AND t.category = 'govt_it'
JOIN subject_topic AS st ON st.subject_id = q.subject_id AND st.name = t.name
WHERE true
ON CONFLICT DO NOTHING;
