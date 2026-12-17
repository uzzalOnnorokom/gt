-- A security code for each allowed email, so its user can open the app offline (the login page's offline mode).
-- An admin makes the code on the user's page and gives it to them; the code stays readable here for the admin.
-- Phones get only a salted PBKDF2 hash of it (GET /api/sync/offline-logins), with each sync.

ALTER TABLE allowed_email ADD COLUMN offline_code TEXT
    CHECK (offline_code IS NULL OR (length(offline_code) = 6 AND offline_code NOT GLOB '*[^0-9]*'));
ALTER TABLE allowed_email ADD COLUMN offline_code_salt TEXT;
ALTER TABLE allowed_email ADD COLUMN offline_code_hash TEXT;
