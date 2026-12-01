-- Exams and attempts for signed-in users. Apply after schema.sql.
-- Enable PRAGMA foreign_keys = ON on every connection.
-- Timestamps are UTC text in SQLite datetime() form: 'YYYY-MM-DD HH:MM:SS'.

CREATE TABLE IF NOT EXISTS app_user (
    id INTEGER PRIMARY KEY,
    auth_provider TEXT NOT NULL CHECK (length(trim(auth_provider)) > 0),
    auth_subject TEXT NOT NULL CHECK (length(trim(auth_subject)) > 0),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
    email TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')) CHECK (created_at = datetime(created_at)),
    UNIQUE (auth_provider, auth_subject)
) STRICT;

-- Count and time choices offered on the create-exam form. A custom count and time are also allowed.
CREATE TABLE IF NOT EXISTS exam_time_preset (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE CHECK (
        length(slug) > 0 AND slug NOT GLOB '*[^a-z0-9-]*'
    ),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    question_count INTEGER NOT NULL CHECK (question_count BETWEEN 1 AND 200),
    duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 60 AND 14400),
    is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1))
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_exam_time_preset_default
    ON exam_time_preset(is_default) WHERE is_default = 1;

INSERT INTO exam_time_preset (slug, name, question_count, duration_seconds, is_default) VALUES
    ('quick-10', '10 MCQ in 8 minutes', 10, 480, 0),
    ('practice-25', '25 MCQ in 20 minutes', 25, 1200, 1),
    ('half-50', '50 MCQ in 40 minutes', 50, 2400, 0),
    ('full-100', '100 MCQ in 60 minutes', 100, 3600, 0),
    ('long-200', '200 MCQ in 120 minutes', 200, 7200, 0)
ON CONFLICT (slug) DO NOTHING;

-- question_set_mode 'fixed' stores one drawn set in exam_question, so every attempt gets the same questions.
-- 'per_attempt' draws a new set from exam_candidate_question for each attempt.
CREATE TABLE IF NOT EXISTS exam (
    id INTEGER PRIMARY KEY,
    created_by_user_id INTEGER NOT NULL REFERENCES app_user(id),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT,
    question_set_mode TEXT NOT NULL DEFAULT 'fixed' CHECK (question_set_mode IN ('fixed', 'per_attempt')),
    question_count INTEGER NOT NULL DEFAULT 25 CHECK (question_count BETWEEN 1 AND 200),
    duration_seconds INTEGER NOT NULL DEFAULT 1200 CHECK (duration_seconds BETWEEN 60 AND 14400),
    marks_per_correct REAL NOT NULL DEFAULT 1 CHECK (marks_per_correct > 0),
    negative_marks_per_wrong REAL NOT NULL DEFAULT 0 CHECK (
        negative_marks_per_wrong >= 0 AND negative_marks_per_wrong <= marks_per_correct
    ),
    shuffle_questions INTEGER NOT NULL DEFAULT 1 CHECK (shuffle_questions IN (0, 1)),
    shuffle_options INTEGER NOT NULL DEFAULT 1 CHECK (shuffle_options IN (0, 1)),
    max_attempts INTEGER CHECK (max_attempts IS NULL OR max_attempts >= 1),
    created_at TEXT NOT NULL DEFAULT (datetime('now')) CHECK (created_at = datetime(created_at)),
    archived_at TEXT CHECK (archived_at IS NULL OR archived_at = datetime(archived_at))
) STRICT;

CREATE INDEX IF NOT EXISTS ix_exam_creator ON exam(created_by_user_id, created_at);

-- Without filter rows an exam draws from every MCQ. Rows of one filter table are ORed;
-- topic and source filters together are ANDed.
CREATE TABLE IF NOT EXISTS exam_topic_filter (
    exam_id INTEGER NOT NULL REFERENCES exam(id) ON DELETE CASCADE,
    topic_id INTEGER NOT NULL REFERENCES topic(id),
    PRIMARY KEY (exam_id, topic_id)
) STRICT;

CREATE TABLE IF NOT EXISTS exam_source_filter (
    exam_id INTEGER NOT NULL REFERENCES exam(id) ON DELETE CASCADE,
    exam_origin_id INTEGER NOT NULL REFERENCES exam_origin(id),
    PRIMARY KEY (exam_id, exam_origin_id)
) STRICT;

CREATE VIEW IF NOT EXISTS exam_candidate_question AS
SELECT e.id AS exam_id, q.id AS question_id
FROM exam AS e
JOIN question AS q ON q.question_type = 'mcq'
WHERE (NOT EXISTS (SELECT 1 FROM exam_topic_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_topic_filter AS f
                  JOIN question_topic AS qt ON qt.topic_id = f.topic_id
                  WHERE f.exam_id = e.id AND qt.question_id = q.id))
  AND (NOT EXISTS (SELECT 1 FROM exam_source_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_source_filter AS f
                  JOIN question_exam_origin AS m ON m.exam_origin_id = f.exam_origin_id
                  WHERE f.exam_id = e.id AND m.question_id = q.id));

CREATE TABLE IF NOT EXISTS exam_question (
    exam_id INTEGER NOT NULL REFERENCES exam(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 1),
    question_id INTEGER NOT NULL REFERENCES question(id),
    PRIMARY KEY (exam_id, position),
    UNIQUE (exam_id, question_id)
) STRICT;

CREATE TRIGGER IF NOT EXISTS trg_exam_question_insert
BEFORE INSERT ON exam_question
BEGIN
    SELECT RAISE(ABORT, 'exam questions must be MCQs')
    WHERE (SELECT question_type FROM question WHERE id = NEW.question_id) IS NOT 'mcq';
    SELECT RAISE(ABORT, 'only fixed exams store a question set')
    WHERE (SELECT question_set_mode FROM exam WHERE id = NEW.exam_id) IS NOT 'fixed';
    SELECT RAISE(ABORT, 'position exceeds the exam question_count')
    WHERE NEW.position > (SELECT question_count FROM exam WHERE id = NEW.exam_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_exam_question_update
BEFORE UPDATE ON exam_question
BEGIN
    SELECT RAISE(ABORT, 'delete and insert exam_question rows instead of updating them');
END;

CREATE TRIGGER IF NOT EXISTS trg_exam_question_set_shape
BEFORE UPDATE OF question_set_mode, question_count ON exam
WHEN EXISTS (SELECT 1 FROM exam_question AS x
             WHERE x.exam_id = NEW.id
               AND (NEW.question_set_mode <> 'fixed' OR x.position > NEW.question_count))
BEGIN
    SELECT RAISE(ABORT, 'remove exam_question rows that no longer fit the exam first');
END;

-- An attempt copies the scoring rules and fixes its deadline when it starts,
-- so editing the exam later does not change past results.
CREATE TABLE IF NOT EXISTS exam_attempt (
    id INTEGER PRIMARY KEY,
    exam_id INTEGER NOT NULL REFERENCES exam(id),
    user_id INTEGER NOT NULL REFERENCES app_user(id),
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'expired')),
    started_at TEXT NOT NULL DEFAULT (datetime('now')) CHECK (started_at = datetime(started_at)),
    deadline_at TEXT NOT NULL CHECK (deadline_at = datetime(deadline_at) AND deadline_at > started_at),
    ended_at TEXT CHECK (ended_at IS NULL OR (ended_at = datetime(ended_at) AND ended_at >= started_at)),
    marks_per_correct REAL NOT NULL CHECK (marks_per_correct > 0),
    negative_marks_per_wrong REAL NOT NULL CHECK (negative_marks_per_wrong >= 0),
    CHECK ((status = 'in_progress') = (ended_at IS NULL)),
    CHECK (status <> 'expired' OR ended_at = deadline_at)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_exam_attempt_active
    ON exam_attempt(exam_id, user_id) WHERE status = 'in_progress';
CREATE INDEX IF NOT EXISTS ix_exam_attempt_user ON exam_attempt(user_id, started_at);
CREATE INDEX IF NOT EXISTS ix_exam_attempt_open ON exam_attempt(deadline_at) WHERE status = 'in_progress';

CREATE TRIGGER IF NOT EXISTS trg_exam_attempt_start
BEFORE INSERT ON exam_attempt
BEGIN
    SELECT RAISE(ABORT, 'a new attempt must be in_progress')
    WHERE NEW.status IS NOT 'in_progress';
    SELECT RAISE(ABORT, 'exam is not available to this user')
    WHERE NOT EXISTS (SELECT 1 FROM exam
                      WHERE id = NEW.exam_id AND archived_at IS NULL
                        AND created_by_user_id = NEW.user_id);
    SELECT RAISE(ABORT, 'attempt limit reached')
    WHERE (SELECT max_attempts FROM exam WHERE id = NEW.exam_id)
          <= (SELECT count(*) FROM exam_attempt WHERE exam_id = NEW.exam_id AND user_id = NEW.user_id);
END;

CREATE TRIGGER IF NOT EXISTS trg_exam_attempt_fixed_fields
BEFORE UPDATE OF exam_id, user_id, started_at, deadline_at, marks_per_correct, negative_marks_per_wrong
ON exam_attempt
BEGIN
    SELECT RAISE(ABORT, 'attempt identity, timing and scoring cannot change');
END;

CREATE TRIGGER IF NOT EXISTS trg_exam_attempt_closed
BEFORE UPDATE ON exam_attempt
WHEN OLD.status <> 'in_progress'
BEGIN
    SELECT RAISE(ABORT, 'a finished attempt cannot change');
END;

-- The questions an attempt shows, in display order, with each question's displayed option order.
CREATE TABLE IF NOT EXISTS attempt_question (
    attempt_id INTEGER NOT NULL REFERENCES exam_attempt(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 1),
    question_id INTEGER NOT NULL REFERENCES question(id),
    option_order_json TEXT NOT NULL CHECK (json_type(option_order_json) = 'array'),
    selected_option TEXT,
    answered_at TEXT CHECK (answered_at IS NULL OR answered_at = datetime(answered_at)),
    marked_for_review INTEGER NOT NULL DEFAULT 0 CHECK (marked_for_review IN (0, 1)),
    CHECK ((selected_option IS NULL) = (answered_at IS NULL)),
    PRIMARY KEY (attempt_id, position),
    UNIQUE (attempt_id, question_id)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_attempt_question_question ON attempt_question(question_id);

CREATE TRIGGER IF NOT EXISTS trg_attempt_question_insert
BEFORE INSERT ON attempt_question
BEGIN
    SELECT RAISE(ABORT, 'exam questions must be MCQs')
    WHERE (SELECT question_type FROM question WHERE id = NEW.question_id) IS NOT 'mcq';
    SELECT RAISE(ABORT, 'attempt is not in progress')
    WHERE (SELECT status FROM exam_attempt WHERE id = NEW.attempt_id) IS NOT 'in_progress';
    SELECT RAISE(ABORT, 'option_order_json must list each question option once')
    WHERE json_array_length(NEW.option_order_json)
              <> (SELECT json_array_length(options_json) FROM question WHERE id = NEW.question_id)
       OR (SELECT count(DISTINCT value) FROM json_each(NEW.option_order_json))
              <> json_array_length(NEW.option_order_json)
       OR EXISTS (SELECT 1 FROM json_each(NEW.option_order_json) AS o
                  WHERE NOT EXISTS (SELECT 1 FROM question AS q, json_each(q.options_json) AS p
                                    WHERE q.id = NEW.question_id AND p.value = o.value));
END;

CREATE TRIGGER IF NOT EXISTS trg_attempt_question_fixed_fields
BEFORE UPDATE OF attempt_id, position, question_id, option_order_json ON attempt_question
BEGIN
    SELECT RAISE(ABORT, 'only the answer and review flag of an attempt question can change');
END;

CREATE TRIGGER IF NOT EXISTS trg_attempt_question_answer
BEFORE UPDATE OF selected_option, answered_at, marked_for_review ON attempt_question
BEGIN
    SELECT RAISE(ABORT, 'attempt is not in progress')
    WHERE (SELECT status FROM exam_attempt WHERE id = NEW.attempt_id) IS NOT 'in_progress';
    SELECT RAISE(ABORT, 'time is up')
    WHERE datetime('now') > (SELECT deadline_at FROM exam_attempt WHERE id = NEW.attempt_id);
    SELECT RAISE(ABORT, 'selected_option must be one of the question options')
    WHERE NEW.selected_option IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM json_each(NEW.option_order_json) WHERE value = NEW.selected_option);
END;

-- Scores use the current answer key, so a corrected answer also corrects past results.
CREATE VIEW IF NOT EXISTS exam_attempt_result AS
SELECT a.id AS attempt_id, a.exam_id, e.title AS exam_title, a.user_id, a.status,
       a.started_at, a.deadline_at, a.ended_at,
       CASE WHEN a.ended_at IS NOT NULL
            THEN CAST(round((julianday(a.ended_at) - julianday(a.started_at)) * 86400) AS INTEGER)
       END AS time_taken_seconds,
       count(aq.position) AS question_count,
       count(*) FILTER (WHERE aq.selected_option = q.answer) AS correct_count,
       count(*) FILTER (WHERE aq.selected_option <> q.answer) AS wrong_count,
       count(*) FILTER (WHERE aq.position IS NOT NULL AND aq.selected_option IS NULL) AS skipped_count,
       count(aq.position) * a.marks_per_correct AS full_marks,
       count(*) FILTER (WHERE aq.selected_option = q.answer) * a.marks_per_correct
           - count(*) FILTER (WHERE aq.selected_option <> q.answer) * a.negative_marks_per_wrong AS score
FROM exam_attempt AS a
JOIN exam AS e ON e.id = a.exam_id
LEFT JOIN attempt_question AS aq ON aq.attempt_id = a.id
LEFT JOIN question AS q ON q.id = aq.question_id
-- user_id and exam_id do not change the groups; listing them lets a WHERE on either reach the base table.
GROUP BY a.id, a.user_id, a.exam_id;

CREATE VIEW IF NOT EXISTS user_topic_performance AS
SELECT a.user_id, t.id AS topic_id, t.slug, t.name,
       count(*) AS question_count,
       count(*) FILTER (WHERE aq.selected_option IS NOT NULL) AS answered_count,
       count(*) FILTER (WHERE aq.selected_option = q.answer) AS correct_count,
       round(100.0 * count(*) FILTER (WHERE aq.selected_option = q.answer)
             / NULLIF(count(*) FILTER (WHERE aq.selected_option IS NOT NULL), 0), 1) AS accuracy_percent
FROM exam_attempt AS a
JOIN attempt_question AS aq ON aq.attempt_id = a.id
JOIN question AS q ON q.id = aq.question_id
JOIN question_topic AS qt ON qt.question_id = q.id
JOIN topic AS t ON t.id = qt.topic_id
WHERE a.status <> 'in_progress'
GROUP BY a.user_id, t.id;
