-- Holding a user's app updates. An admin can stop new bank updates from reaching one user's app: the feed
-- (GET /api/sync/changes) then stops for them at the seq that was published when the hold began, whatever is
-- published later. Clearing the hold lets the app catch up on its next sync. Admins' apps are never held.

ALTER TABLE allowed_email ADD COLUMN sync_hold_seq INTEGER CHECK (sync_hold_seq IS NULL OR sync_hold_seq >= 0);
ALTER TABLE allowed_email ADD COLUMN sync_hold_at TEXT;
