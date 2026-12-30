-- Pictures in questions and concepts. The picture itself is in the R2 bucket (binding MEDIA) under its key; this
-- row records who added it and its size, for listing and cleaning up later. Texts point at a picture with a line
-- ![description](img:KEY){size}, which the site draws (src/client/questionText.tsx).

CREATE TABLE IF NOT EXISTS media (
    key TEXT PRIMARY KEY CHECK (length(key) BETWEEN 16 AND 64),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/webp', 'image/jpeg', 'image/png')),
    bytes INTEGER NOT NULL CHECK (bytes > 0),
    width INTEGER NOT NULL CHECK (width > 0),
    height INTEGER NOT NULL CHECK (height > 0),
    created_by_user_id INTEGER REFERENCES app_user(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;
