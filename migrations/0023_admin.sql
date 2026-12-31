-- Admins made on the Users page. Besides the emails in ADMIN_EMAILS (the main admins, set in wrangler.jsonc and
-- not changed from the site), an admin may make any allowed email an admin, or take that back. An admin made here
-- is an admin everywhere, like a main admin: every class and bank menu, the Admin menu, no offline code.

ALTER TABLE allowed_email ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));
