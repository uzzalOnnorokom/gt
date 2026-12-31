import type { Database } from '@sqlite.org/sqlite-wasm';
import { SYNC_TABLES, type SyncLinkTable, type SyncPage, type SyncTable } from '../shared/types';
import { getMeta, setMeta } from './db';
import type { SyncState } from '../shared/local';

// Applies pages of the server's change feed (GET /api/sync/changes) to the phone's database.
// The feed holds only the classes the user may see, and names them (scope). When they change, the phone first
// removes every class it may no longer have, with its questions, concepts and series and the exams and results taken
// here in it (results already sent stay on the site); a class gained has older rows the phone never got, so the feed
// is read again from the start.

// Insert order: question_exam_source refers to question_exam_origin. Deletes go in reverse.
const LINK_TABLES: SyncLinkTable[] = [
  'question_exam_origin', 'question_exam_source', 'question_unattributed_source', 'question_topic', 'question_subject_topic',
  'concept_topic', 'concept_question', 'concept_series_item',
];

/** The table each link table's rows belong to, and the column naming that row. */
const linkOwner = (link: SyncLinkTable): ['question' | 'concept' | 'concept_series', string] =>
  (link === 'concept_series_item' ? ['concept_series', 'series_id']
    : link.startsWith('concept_') ? ['concept', 'concept_id'] : ['question', 'question_id']);

// The bank rows a fresh database has from the migrations' seed data, children first.
const BANK_TABLES: string[] = [...[...LINK_TABLES].reverse(), ...[...SYNC_TABLES].reverse(), 'exam_time_preset'];

export function syncState(db: Database): SyncState {
  return {
    seq: Number(getMeta(db, 'sync_seq') ?? 0),
    syncedAt: getMeta(db, 'synced_at') ?? null,
    questions: Number(db.selectValue('SELECT count(*) FROM question WHERE archived_at IS NULL')),
  };
}

const run = (db: Database, sql: string, bind: (string | number | null)[] = []) => db.exec({ sql, bind });

function insertRow(db: Database, table: string, row: Record<string, unknown>, upsert: boolean) {
  const updated = Object.keys(row).filter((c) => c !== 'id');
  // The feed does not send question_hash: only the server's import uses it, so a stand-in keeps the column valid.
  const full = table === 'question' ? { ...row, question_hash: String(row.id).padStart(64, '0') } : row;
  const columns = Object.keys(full);
  const conflict = upsert ? ` ON CONFLICT (id) DO UPDATE SET ${updated.map((c) => `${c} = excluded.${c}`).join(', ')}` : '';
  run(
    db,
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `?${i + 1}`).join(', ')})${conflict}`,
    columns.map((c) => full[c] as string | number | null),
  );
}

function deleteRow(db: Database, table: SyncTable, id: number) {
  try {
    db.transaction('DEFERRED', () => {
      if (table === 'question' || table === 'concept' || table === 'concept_series') {
        // A concept also leaves the series it was in (the series' own change brings their new order).
        if (table === 'concept') run(db, 'DELETE FROM concept_series_item WHERE concept_id = ?1', [id]);
        for (const link of [...LINK_TABLES].reverse()) {
          const [owner, column] = linkOwner(link);
          if (owner === table) run(db, `DELETE FROM ${link} WHERE ${column} = ?1`, [id]);
        }
      }
      run(db, `DELETE FROM ${table} WHERE id = ?1`, [id]);
    });
  } catch (error) {
    // Past attempts on this phone still use it. A question is hidden instead; anything else stays as it is.
    if (table === 'question') run(db, "UPDATE question SET archived_at = coalesce(archived_at, datetime('now')) WHERE id = ?1", [id]);
    else console.warn(`Kept ${table} ${id}, still in use here`, error);
  }
}

// The classes the phone's rows were downloaded for, as the feed names them: a JSON list, or 'all'. A phone synced
// before the feed was limited to classes has every class.
const ALL = 'all';

/** Every row of these classes, and the exams and results taken here in them, gone from the phone. */
function removeClasses(db: Database, classIds: number[]) {
  if (!classIds.length) return;
  const ids = JSON.stringify(classIds);
  const inClasses = '(SELECT value FROM json_each(?1))';
  const subjects = `(SELECT id FROM subject WHERE class_id IN ${inClasses})`;
  const exams = `(SELECT id FROM exam WHERE class_id IN ${inClasses})`;
  const attempts = `(SELECT id FROM exam_attempt WHERE exam_id IN ${exams})`;
  const questions = `(SELECT id FROM question WHERE class_id IN ${inClasses})`;
  const concepts = `(SELECT id FROM concept WHERE class_id IN ${inClasses})`;
  const series = `(SELECT id FROM concept_series WHERE class_id IN ${inClasses})`;
  // The order keeps every row's references whole; foreign keys are off only so a stray row elsewhere cannot stop it.
  const statements = [
    `DELETE FROM attempt_question WHERE attempt_id IN ${attempts}`,
    `DELETE FROM local_upload WHERE kind = 'attempt' AND local_id IN ${attempts}`,
    `DELETE FROM exam_attempt WHERE exam_id IN ${exams}`,
    ...['exam_question', 'exam_subject_filter', 'exam_chapter_filter', 'exam_topic_filter', 'exam_source_filter']
      .map((t) => `DELETE FROM ${t} WHERE exam_id IN ${exams}`),
    `DELETE FROM local_upload WHERE kind = 'exam' AND local_id IN ${exams}`,
    `DELETE FROM exam WHERE class_id IN ${inClasses}`,
    `DELETE FROM concept_read WHERE concept_id IN ${concepts}`,
    `DELETE FROM concept_series_item WHERE series_id IN ${series} OR concept_id IN ${concepts}`,
    `DELETE FROM concept_question WHERE concept_id IN ${concepts} OR question_id IN ${questions}`,
    `DELETE FROM concept_topic WHERE concept_id IN ${concepts}`,
    `DELETE FROM concept_series WHERE class_id IN ${inClasses}`,
    `DELETE FROM concept WHERE class_id IN ${inClasses}`,
    ...['question_exam_source', 'question_exam_origin', 'question_unattributed_source', 'question_topic', 'question_subject_topic']
      .map((t) => `DELETE FROM ${t} WHERE question_id IN ${questions}`),
    `DELETE FROM question WHERE class_id IN ${inClasses}`,
    `DELETE FROM subject_topic WHERE subject_id IN ${subjects}`,
    `DELETE FROM chapter WHERE subject_id IN ${subjects}`,
    `DELETE FROM subject WHERE class_id IN ${inClasses}`,
    `DELETE FROM class WHERE id IN ${inClasses}`,
  ];
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.transaction(() => {
      for (const sql of statements) run(db, sql, [ids]);
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

/**
 * Brings the phone to the classes a page was made for: removes the classes it may no longer have, and says whether
 * the feed must be read again from the start for a class it gained.
 */
function followScope(db: Database, page: SyncPage): boolean {
  if (page.scope === undefined) return false;
  const now = page.scope === null ? ALL : JSON.stringify(page.scope);
  const stored = getMeta(db, 'sync_scope') ?? ALL;
  if (now === stored) return false;
  const before = stored === ALL ? null : (JSON.parse(stored) as number[]);
  const after = page.scope;
  if (after !== null) {
    const here = (db.selectValues('SELECT id FROM class') as number[]).map(Number);
    removeClasses(db, here.filter((id) => !after.includes(id)));
  }
  setMeta(db, 'sync_scope', now);
  // Gained: every class, from a list; or a class the list before did not have.
  return before !== null && (after === null || after.some((id) => !before.includes(id)));
}

export function applyPage(db: Database, page: SyncPage): SyncState {
  const seq = Number(getMeta(db, 'sync_seq') ?? 0);
  if (page.after !== seq) throw new Error(`sync page starts at ${page.after}, expected ${seq}`);
  if (followScope(db, page) && seq > 0) {
    // Read the feed again from the start; this page is not applied, the next one fetched begins at 0.
    setMeta(db, 'sync_seq', '0');
    return { ...syncState(db), restart: true };
  }
  // The feed is ordered by each row's latest change, so a question can arrive before its renamed chapter
  // or a new topic in a later page. Foreign keys are checked again once the feed is applied (and for deletes).
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.transaction(() => upsertPage(db, page));
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  // Deletes go last, children first, so rows changed in this page no longer refer to them.
  for (const table of [...SYNC_TABLES].reverse()) {
    for (const id of page.deleted[table] ?? []) deleteRow(db, table, id);
  }
  if (!page.more) {
    const broken = db.selectObjects('PRAGMA foreign_key_check');
    if (broken.length) console.warn('Rows still refer to missing rows after sync', broken.slice(0, 20));
  }
  setMeta(db, 'sync_seq', String(page.next));
  setMeta(db, 'synced_at', new Date().toISOString());
  return syncState(db);
}

function upsertPage(db: Database, page: SyncPage) {
  // A full sync replaces the seed rows from the migrations, unless exams here already use them.
  if (page.after === 0 && !db.selectValue('SELECT 1 FROM exam LIMIT 1')) {
    for (const table of BANK_TABLES) run(db, `DELETE FROM ${table}`);
  }
  if (page.presets) {
    run(db, 'DELETE FROM exam_time_preset');
    for (const preset of page.presets) insertRow(db, 'exam_time_preset', preset, false);
  }
  for (const table of SYNC_TABLES) {
    for (const row of page.rows[table] ?? []) insertRow(db, table, row, true);
  }
  // Each changed question, concept and series comes with all of its links, which replace the ones kept here.
  // A server older than the concepts or series sends no rows or links for them.
  for (const link of [...LINK_TABLES].reverse()) {
    const [owner, column] = linkOwner(link);
    for (const row of page.rows[owner] ?? []) run(db, `DELETE FROM ${link} WHERE ${column} = ?1`, [row.id as number]);
  }
  for (const link of LINK_TABLES) {
    for (const row of page.links[link] ?? []) insertRow(db, link, row, false);
  }
}
