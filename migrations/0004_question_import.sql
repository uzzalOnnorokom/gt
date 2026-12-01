-- Excel imports wait here for review. A row becomes a question only when an admin approves it.
CREATE TABLE IF NOT EXISTS question_import (
    id INTEGER PRIMARY KEY,
    created_by_user_id INTEGER NOT NULL REFERENCES app_user(id),
    file_name TEXT NOT NULL CHECK (length(trim(file_name)) > 0),
    -- Used for rows that do not name their own source exam.
    default_exam_origin_id INTEGER REFERENCES exam_origin(id) ON DELETE SET NULL,
    default_source_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')) CHECK (created_at = datetime(created_at))
) STRICT;

CREATE TABLE IF NOT EXISTS question_import_row (
    id INTEGER PRIMARY KEY,
    import_id INTEGER NOT NULL REFERENCES question_import(id) ON DELETE CASCADE,
    row_number INTEGER NOT NULL CHECK (row_number >= 1),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    -- The draft question, in the API's QuestionInput shape; it may still be invalid.
    data_json TEXT NOT NULL CHECK (json_type(data_json) = 'object'),
    -- Spreadsheet values that could not be matched, such as an unknown topic.
    notes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_type(notes_json) = 'array'),
    question_hash TEXT NOT NULL,
    -- The draft's hash under every importer setting, to find duplicates already in the bank.
    hashes_json TEXT NOT NULL CHECK (json_type(hashes_json) = 'array'),
    question_id INTEGER REFERENCES question(id),
    reviewed_at TEXT CHECK (reviewed_at IS NULL OR reviewed_at = datetime(reviewed_at)),
    CHECK ((status = 'approved') = (question_id IS NOT NULL)),
    UNIQUE (import_id, row_number)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_question_import_row_hash ON question_import_row(import_id, question_hash);
