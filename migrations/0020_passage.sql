-- English passages: the HSC English Second Paper kind of question, kept apart from MCQ and written questions.
-- A passage has an instruction ("Fill in the blanks with articles"), a text with blanks written [a] [b] …, an
-- optional box of words to choose from, and its marks. Two kinds:
--   gap      every blank has its answer (blanks_json), and a typed answer is checked against it.
--   written  the student writes it on paper (narration, transformation, composition) and marks it
--            themselves against the model answer.
-- Each passage sits in a class and subject, optionally a chapter of the subject (the paper it came from,
-- "Model Question 1") with its number there, and one of the subject's topics (Articles, Prepositions …).
-- Only the website has passages for now; the phone's change feed does not carry them.

CREATE TABLE IF NOT EXISTS passage (
    id INTEGER PRIMARY KEY,
    passage_hash TEXT NOT NULL UNIQUE CHECK (length(passage_hash) = 64),
    kind TEXT NOT NULL CHECK (kind IN ('gap', 'written')),
    class_id INTEGER NOT NULL REFERENCES class(id),
    subject_id INTEGER NOT NULL REFERENCES subject(id),
    subject_topic_id INTEGER REFERENCES subject_topic(id) ON DELETE SET NULL,
    instruction TEXT NOT NULL CHECK (length(trim(instruction)) > 0),
    body TEXT NOT NULL DEFAULT '',
    -- The words or phrases to choose from, one per line.
    box TEXT,
    -- gap: [{"label": "a", "answer": "an | a"}, …] in the order of the text. written: [].
    -- An answer lists the accepted ones with "|"; a blank written twice in the text ("what does [a] look
    -- like" style) gives its parts with "..."; "~" first marks a sample answer the student judges themselves.
    blanks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_type(blanks_json) = 'array'),
    -- written: the model answer.
    answer TEXT,
    marks REAL NOT NULL CHECK (marks > 0 AND marks <= 100),
    chapter_id INTEGER REFERENCES chapter(id),
    number INTEGER CHECK (number IS NULL OR number BETWEEN 1 AND 999),
    created_by_user_id INTEGER REFERENCES app_user(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    archived_at TEXT,
    CHECK (kind <> 'gap' OR json_array_length(blanks_json) > 0),
    CHECK (kind <> 'written' OR (answer IS NOT NULL AND length(trim(answer)) > 0 AND json_array_length(blanks_json) = 0))
) STRICT;

CREATE INDEX IF NOT EXISTS ix_passage_place ON passage(class_id, subject_id, subject_topic_id);
CREATE INDEX IF NOT EXISTS ix_passage_chapter ON passage(chapter_id, number);

-- The subject must be in the class, and the chapter and the topic in the subject, as for questions.
CREATE TRIGGER IF NOT EXISTS trg_passage_placement_insert BEFORE INSERT ON passage
WHEN NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id)
  OR (NEW.chapter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id = NEW.subject_id))
  OR (NEW.subject_topic_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM subject_topic WHERE id = NEW.subject_topic_id AND subject_id = NEW.subject_id))
BEGIN
    SELECT RAISE(ABORT, 'passage placement: subject outside the class, or chapter or topic outside the subject');
END;
CREATE TRIGGER IF NOT EXISTS trg_passage_placement_update BEFORE UPDATE OF class_id, subject_id, chapter_id, subject_topic_id ON passage
WHEN NOT EXISTS (SELECT 1 FROM subject WHERE id = NEW.subject_id AND class_id = NEW.class_id)
  OR (NEW.chapter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chapter WHERE id = NEW.chapter_id AND subject_id = NEW.subject_id))
  OR (NEW.subject_topic_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM subject_topic WHERE id = NEW.subject_topic_id AND subject_id = NEW.subject_id))
BEGIN
    SELECT RAISE(ABORT, 'passage placement: subject outside the class, or chapter or topic outside the subject');
END;

-- One sitting: a single passage to practise, a whole paper (a chapter), or one passage from each of some
-- topics. deadline_at is null when it has no time limit. score counts what is marked so far: the student may
-- still judge sample answers and written passages after submitting.
CREATE TABLE IF NOT EXISTS passage_attempt (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES app_user(id),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'expired')),
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    deadline_at TEXT CHECK (deadline_at IS NULL OR deadline_at > started_at),
    ended_at TEXT,
    total REAL NOT NULL CHECK (total > 0),
    score REAL NOT NULL DEFAULT 0,
    CHECK ((status = 'in_progress') = (ended_at IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS ix_passage_attempt_user ON passage_attempt(user_id, started_at DESC);

-- responses_json: what was typed, {"a": ["an"], "c": ["what does", "look like"]}.
-- judged_json: after submitting, each blank's result, {"a": "right", "b": "wrong", "d": "self"}; a sample
-- answer ("self") becomes "right" or "wrong" when the student judges it.
CREATE TABLE IF NOT EXISTS passage_attempt_item (
    attempt_id INTEGER NOT NULL REFERENCES passage_attempt(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 1),
    passage_id INTEGER NOT NULL REFERENCES passage(id),
    responses_json TEXT NOT NULL DEFAULT '{}' CHECK (json_type(responses_json) = 'object'),
    judged_json TEXT NOT NULL DEFAULT '{}' CHECK (json_type(judged_json) = 'object'),
    self_mark TEXT CHECK (self_mark IS NULL OR self_mark IN ('knew', 'partly', 'missed')),
    score REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (attempt_id, position)
) STRICT, WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS ix_passage_attempt_item_passage ON passage_attempt_item(passage_id);

-- The Passages menu joins the question bank menus an admin may give (migrations 0013, 0014).
CREATE TABLE allowed_email_menu_new (
    email TEXT NOT NULL REFERENCES allowed_email(email) ON DELETE CASCADE,
    menu TEXT NOT NULL CHECK (menu IN ('questions', 'classes', 'subjects', 'subject-topics', 'topics', 'sources', 'add', 'concepts', 'passages')),
    PRIMARY KEY (email, menu)
) STRICT, WITHOUT ROWID;
INSERT INTO allowed_email_menu_new (email, menu) SELECT email, menu FROM allowed_email_menu;
DROP TABLE allowed_email_menu;
ALTER TABLE allowed_email_menu_new RENAME TO allowed_email_menu;
