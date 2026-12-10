-- Classes an allowed email may use. An email with no rows here may use every class, as before;
-- once an admin picks classes, that user creates exams in and sees results, history and reports for
-- those classes only. Admins always see every class.

CREATE TABLE IF NOT EXISTS allowed_email_class (
    email TEXT NOT NULL REFERENCES allowed_email(email) ON DELETE CASCADE,
    class_id INTEGER NOT NULL REFERENCES class(id) ON DELETE CASCADE,
    PRIMARY KEY (email, class_id)
) STRICT, WITHOUT ROWID;
