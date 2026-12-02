-- Each topic tag has a category: an education board, a Govt IT exam subject area, or a custom tag.
-- It only groups tags for people; it does not limit which questions a tag may go on.
ALTER TABLE topic ADD COLUMN category TEXT NOT NULL DEFAULT 'custom'
    CHECK (category IN ('board', 'govt_it', 'custom'));

UPDATE topic SET category = 'board'
WHERE slug GLOB '*-board' OR slug = 'all-boards';

-- Every other tag on a Govt IT Exam question came from that question bank.
UPDATE topic SET category = 'govt_it'
WHERE category = 'custom'
  AND id IN (SELECT qt.topic_id FROM question_topic AS qt
             JOIN question AS q ON q.id = qt.question_id
             JOIN class AS k ON k.id = q.class_id
             WHERE k.name = 'Govt IT Exam');
