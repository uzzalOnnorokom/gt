-- Admin approval for the Android app's sync.
--
-- Students' apps download the change feed only up to the latest published seq, so half-finished
-- edits stay off their phones until an admin publishes them from the Sync page. Admins' own apps
-- may sync past it to check the edits first.
--
-- A row's feed entry moves to its newest change, so a row edited again after a publish leaves the
-- published range until the next publish; students keep the version they already have.

CREATE TABLE IF NOT EXISTS sync_release (
    id INTEGER PRIMARY KEY,
    seq INTEGER NOT NULL CHECK (seq >= 0),
    published_by_user_id INTEGER REFERENCES app_user(id) ON DELETE SET NULL,
    published_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- The bank as it is now is already on the site for everyone, so it starts out published.
INSERT INTO sync_release (seq) SELECT coalesce(max(seq), 0) FROM sync_change;
