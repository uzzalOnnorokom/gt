import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm';

// The same migrations as D1, bundled into the app, so the phone's tables match the server's.
const MIGRATIONS = import.meta.glob<string>('../../migrations/*.sql', { query: '?raw', import: 'default', eager: true });

const FILE = '/examghor.sqlite3';

// Triggers that only the server needs. The change-feed triggers record edits for the feed; on the device
// every synced row comes with its updated_at. The placement checks guard admins' edits, which the server
// has already checked, and would reject a question that arrives in the feed before its new chapter.
const SERVER_TRIGGERS = ['trg_sync_%', 'trg_question_placement_%', 'trg_concept_placement_%', 'trg_question_subject_topic_%',
  'trg_concept_series_%']
  .map((pattern) => `name LIKE '${pattern}'`).join(' OR ');

/**
 * Opens the database kept in the origin private file system, or one in memory where that is not
 * available (it is in Android's WebView and in desktop Chrome), then brings its schema up to date.
 */
export async function openDatabase(): Promise<{ db: Database; persistent: boolean }> {
  const sqlite3 = await sqlite3InitModule();
  let db: Database | undefined;
  let persistent = true;
  // The files stay locked until the worker of a closed or reloaded page has ended, so opening is retried.
  // preserveOnInitFailure stops a failed attempt from deleting the stored database, which is the default.
  for (let attempt = 1; !db; attempt++) {
    try {
      const pool = await sqlite3.installOpfsSAHPoolVfs({
        name: 'examghor', preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true,
      } as Parameters<typeof sqlite3.installOpfsSAHPoolVfs>[0]);
      db = new pool.OpfsSAHPoolDb(FILE);
    } catch (error) {
      if (attempt < 8) {
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        continue;
      }
      console.warn('No OPFS; the local database will not be kept', error);
      db = new sqlite3.oo1.DB(':memory:');
      persistent = false;
    }
  }
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return { db, persistent };
}

function migrate(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
    name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const applied = new Set(db.selectValues('SELECT name FROM d1_migrations'));
  const added: string[] = [];
  for (const path of Object.keys(MIGRATIONS).sort()) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (applied.has(name)) continue;
    added.push(name);
    db.transaction(() => {
      db.exec(MIGRATIONS[path]);
      db.exec({ sql: 'INSERT INTO d1_migrations (name) VALUES (?1)', bind: [name] });
    });
  }
  for (const trigger of db.selectValues(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND (${SERVER_TRIGGERS})`)) {
    db.exec(`DROP TRIGGER "${trigger}"`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS local_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
  // An app updated to one with concepts has passed their place in the feed already, so it reads the feed again
  // from the start once. Rows it has are updated in place.
  // The same for series (0018), which an older app skipped in the feed.
  if ((added.includes('0014_concept.sql') || added.includes('0018_concept_series.sql')) && applied.size > 0) {
    db.exec("DELETE FROM local_meta WHERE key = 'sync_seq'");
  }
  // The site's id for each exam and attempt sent to it (0: the site rejected the attempt). A separate table,
  // because the triggers shared with the site keep a finished attempt's row from changing.
  db.exec(`CREATE TABLE IF NOT EXISTS local_upload (
    kind TEXT NOT NULL CHECK (kind IN ('exam', 'attempt')),
    local_id INTEGER NOT NULL,
    cloud_id INTEGER NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (kind, local_id)
  ) STRICT`);
  // Who may open the app offline with a code, as the last sync got them (GET /api/sync/offline-logins).
  db.exec(`CREATE TABLE IF NOT EXISTS local_offline_login (
    email TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    user_json TEXT NOT NULL
  ) STRICT`);
}

/**
 * Empties every table: the bank, exams, attempts, results not yet sent, and the sync position. The app does this
 * when the site says the user may no longer sign in, so a removed user's phone keeps nothing. The schema stays,
 * and VACUUM rewrites the file so the deleted rows are gone from it too.
 */
export function wipe(db: Database) {
  const tables = db.selectValues(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'`,
  ) as string[];
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.transaction(() => {
      for (const table of tables) db.exec(`DELETE FROM "${table}"`);
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  db.exec('VACUUM');
}

export const getMeta = (db: Database, key: string) =>
  db.selectValue('SELECT value FROM local_meta WHERE key = ?1', [key]) as string | undefined;

export const setMeta = (db: Database, key: string, value: string) =>
  db.exec({
    sql: 'INSERT INTO local_meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    bind: [key, value],
  });
