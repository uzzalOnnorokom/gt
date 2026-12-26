-- Written exams: an exam of written questions only, never mixed with MCQs. Each question shows just its prompt;
-- the student opens the answer when they want, then marks it themselves: knew, partly or missed.
-- An exam may have no time limit (timed = 0): its attempts then stay open for 7 days unless finished first.

ALTER TABLE exam ADD COLUMN question_type TEXT NOT NULL DEFAULT 'mcq' CHECK (question_type IN ('mcq', 'written'));
ALTER TABLE exam ADD COLUMN timed INTEGER NOT NULL DEFAULT 1 CHECK (timed IN (0, 1));

ALTER TABLE attempt_question ADD COLUMN self_mark TEXT CHECK (self_mark IS NULL OR self_mark IN ('knew', 'partly', 'missed'));
ALTER TABLE attempt_question ADD COLUMN answer_viewed_at TEXT
    CHECK (answer_viewed_at IS NULL OR answer_viewed_at = datetime(answer_viewed_at));

-- An exam's questions are all of the exam's type. A written question has no options, so its order is [].
DROP TRIGGER IF EXISTS trg_exam_question_insert;
CREATE TRIGGER trg_exam_question_insert
BEFORE INSERT ON exam_question
BEGIN
    SELECT RAISE(ABORT, 'exam questions must match the exam type')
    WHERE (SELECT question_type FROM question WHERE id = NEW.question_id)
          IS NOT (SELECT question_type FROM exam WHERE id = NEW.exam_id);
    SELECT RAISE(ABORT, 'only fixed exams store a question set')
    WHERE (SELECT question_set_mode FROM exam WHERE id = NEW.exam_id) IS NOT 'fixed';
    SELECT RAISE(ABORT, 'position exceeds the exam question_count')
    WHERE NEW.position > (SELECT question_count FROM exam WHERE id = NEW.exam_id);
END;

DROP TRIGGER IF EXISTS trg_attempt_question_insert;
CREATE TRIGGER trg_attempt_question_insert
BEFORE INSERT ON attempt_question
BEGIN
    SELECT RAISE(ABORT, 'exam questions must match the exam type')
    WHERE (SELECT question_type FROM question WHERE id = NEW.question_id)
          IS NOT (SELECT e.question_type FROM exam_attempt AS a JOIN exam AS e ON e.id = a.exam_id WHERE a.id = NEW.attempt_id);
    SELECT RAISE(ABORT, 'attempt is not in progress')
    WHERE (SELECT status FROM exam_attempt WHERE id = NEW.attempt_id) IS NOT 'in_progress';
    SELECT RAISE(ABORT, 'option_order_json must list each question option once')
    WHERE json_array_length(NEW.option_order_json)
              <> coalesce((SELECT json_array_length(options_json) FROM question WHERE id = NEW.question_id), 0)
       OR (SELECT count(DISTINCT value) FROM json_each(NEW.option_order_json))
              <> json_array_length(NEW.option_order_json)
       OR EXISTS (SELECT 1 FROM json_each(NEW.option_order_json) AS o
                  WHERE NOT EXISTS (SELECT 1 FROM question AS q, json_each(q.options_json) AS p
                                    WHERE q.id = NEW.question_id AND p.value = o.value));
    SELECT RAISE(ABORT, 'a written question has no selected option')
    WHERE NEW.selected_option IS NOT NULL
      AND (SELECT question_type FROM question WHERE id = NEW.question_id) = 'written';
    SELECT RAISE(ABORT, 'a question is marked only after its answer is seen')
    WHERE NEW.self_mark IS NOT NULL AND NEW.answer_viewed_at IS NULL;
END;

-- Seeing the answer and marking it follow the same rules as answering an MCQ.
CREATE TRIGGER IF NOT EXISTS trg_attempt_question_self_mark
BEFORE UPDATE OF self_mark, answer_viewed_at ON attempt_question
BEGIN
    SELECT RAISE(ABORT, 'attempt is not in progress')
    WHERE (SELECT status FROM exam_attempt WHERE id = NEW.attempt_id) IS NOT 'in_progress';
    SELECT RAISE(ABORT, 'time is up')
    WHERE datetime('now') > (SELECT deadline_at FROM exam_attempt WHERE id = NEW.attempt_id);
    SELECT RAISE(ABORT, 'only written questions are self-marked')
    WHERE (SELECT question_type FROM question WHERE id = NEW.question_id) IS NOT 'written';
    SELECT RAISE(ABORT, 'a question is marked only after its answer is seen')
    WHERE NEW.self_mark IS NOT NULL AND NEW.answer_viewed_at IS NULL;
    SELECT RAISE(ABORT, 'a seen answer stays seen')
    WHERE OLD.answer_viewed_at IS NOT NULL AND NEW.answer_viewed_at IS NOT OLD.answer_viewed_at;
END;

DROP VIEW IF EXISTS exam_candidate_question;
CREATE VIEW exam_candidate_question AS
SELECT e.id AS exam_id, q.id AS question_id
FROM exam AS e
JOIN question AS q ON q.question_type = e.question_type AND q.archived_at IS NULL AND q.class_id = e.class_id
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

-- A written attempt has no MCQ score; it counts the student's own marks instead.
DROP VIEW IF EXISTS exam_attempt_result;
CREATE VIEW exam_attempt_result AS
SELECT a.id AS attempt_id, a.exam_id, e.title AS exam_title, e.question_type AS exam_type, a.user_id, a.status,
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
           - count(*) FILTER (WHERE aq.selected_option <> q.answer) * a.negative_marks_per_wrong AS score,
       count(*) FILTER (WHERE aq.self_mark = 'knew') AS knew_count,
       count(*) FILTER (WHERE aq.self_mark = 'partly') AS partly_count,
       count(*) FILTER (WHERE aq.self_mark = 'missed') AS missed_count
FROM exam_attempt AS a
JOIN exam AS e ON e.id = a.exam_id
LEFT JOIN attempt_question AS aq ON aq.attempt_id = a.id
LEFT JOIN question AS q ON q.id = aq.question_id
GROUP BY a.id, a.user_id, a.exam_id;

-- Topic accuracy is about MCQ answers only.
DROP VIEW IF EXISTS user_topic_performance;
CREATE VIEW user_topic_performance AS
SELECT a.user_id, t.id AS topic_id, t.slug, t.name,
       count(*) AS question_count,
       count(*) FILTER (WHERE aq.selected_option IS NOT NULL) AS answered_count,
       count(*) FILTER (WHERE aq.selected_option = q.answer) AS correct_count,
       round(100.0 * count(*) FILTER (WHERE aq.selected_option = q.answer)
             / NULLIF(count(*) FILTER (WHERE aq.selected_option IS NOT NULL), 0), 1) AS accuracy_percent
FROM exam_attempt AS a
JOIN attempt_question AS aq ON aq.attempt_id = a.id
JOIN question AS q ON q.id = aq.question_id AND q.question_type = 'mcq'
JOIN question_topic AS qt ON qt.question_id = q.id
JOIN topic AS t ON t.id = qt.topic_id
WHERE a.status <> 'in_progress'
GROUP BY a.user_id, t.id;
