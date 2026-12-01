-- Only these emails, plus the admins listed in ADMIN_EMAILS, may sign in.
CREATE TABLE IF NOT EXISTS allowed_email (
    email TEXT PRIMARY KEY CHECK (email = lower(trim(email)) AND email LIKE '%_@_%._%'),
    added_by_user_id INTEGER REFERENCES app_user(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')) CHECK (created_at = datetime(created_at))
) STRICT;
