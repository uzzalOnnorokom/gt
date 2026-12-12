-- Question bank menus an allowed email may use, each with everything in it (seeing, adding, editing,
-- deleting). Only admins set these, and the Admin menu (users, sync) is never given out.
-- A user with picked classes works on those classes only in these menus too.

CREATE TABLE IF NOT EXISTS allowed_email_menu (
    email TEXT NOT NULL REFERENCES allowed_email(email) ON DELETE CASCADE,
    menu TEXT NOT NULL CHECK (menu IN ('questions', 'classes', 'subjects', 'subject-topics', 'topics', 'sources', 'add')),
    PRIMARY KEY (email, menu)
) STRICT, WITHOUT ROWID;
