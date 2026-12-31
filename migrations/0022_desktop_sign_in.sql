-- Sign-in for the desktop app. Google does not sign in inside an app's own window, so the app opens the site's
-- Google sign-in in the computer's browser with a challenge (the SHA-256 of a secret only the app holds). After
-- signing in, the site hands the browser a one-time code for the app (examghor://signed-in?code=…), and the app
-- trades the code and its secret for a bearer token (POST /auth/desktop/token). A code lasts five minutes and
-- works once.

CREATE TABLE IF NOT EXISTS desktop_sign_in (
    code TEXT PRIMARY KEY CHECK (length(code) >= 32),
    challenge TEXT NOT NULL CHECK (length(challenge) = 43),
    user_id INTEGER NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT, WITHOUT ROWID;
