-- Exam results taken in the Android app, sent to the site.
--
-- An admin turns uploading on per allowed email and may limit it to attempts started within a time range
-- (UTC, 'YYYY-MM-DD HH:MM:SS'; NULL leaves that end open). Admins' own results always upload.
-- The phone sends each finished attempt with its exam; the site stores them as new rows with its own ids.

ALTER TABLE allowed_email ADD COLUMN upload_enabled INTEGER NOT NULL DEFAULT 0 CHECK (upload_enabled IN (0, 1));
ALTER TABLE allowed_email ADD COLUMN upload_from TEXT;
ALTER TABLE allowed_email ADD COLUMN upload_to TEXT;

-- Which phone exam or attempt became which row here. A phone that resends an attempt, for example because
-- the reply was lost, gets the same ids back instead of a second copy.
CREATE TABLE IF NOT EXISTS device_upload (
    device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 8 AND 64),
    kind TEXT NOT NULL CHECK (kind IN ('exam', 'attempt')),
    local_id INTEGER NOT NULL,
    cloud_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (device_id, kind, local_id)
) STRICT, WITHOUT ROWID;
