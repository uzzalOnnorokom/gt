-- Deleting a question from the website archives it: past attempts keep it, new exams never draw it.
ALTER TABLE question ADD COLUMN archived_at TEXT
    CHECK (archived_at IS NULL OR archived_at = datetime(archived_at));

DROP VIEW IF EXISTS exam_candidate_question;

CREATE VIEW exam_candidate_question AS
SELECT e.id AS exam_id, q.id AS question_id
FROM exam AS e
JOIN question AS q ON q.question_type = 'mcq' AND q.archived_at IS NULL
WHERE (NOT EXISTS (SELECT 1 FROM exam_topic_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_topic_filter AS f
                  JOIN question_topic AS qt ON qt.topic_id = f.topic_id
                  WHERE f.exam_id = e.id AND qt.question_id = q.id))
  AND (NOT EXISTS (SELECT 1 FROM exam_source_filter AS f WHERE f.exam_id = e.id)
       OR EXISTS (SELECT 1 FROM exam_source_filter AS f
                  JOIN question_exam_origin AS m ON m.exam_origin_id = f.exam_origin_id
                  WHERE f.exam_id = e.id AND m.question_id = q.id));
