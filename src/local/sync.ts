import type { Database } from '@sqlite.org/sqlite-wasm';
import { SYNC_TABLES, type SyncLinkTable, type SyncPage, type SyncTable } from '../shared/types';
import { getMeta, setMeta } from './db';
import type { SyncState } from '../shared/local';

// Applies pages of the server's change feed (GET /api/sync/changes) to the phone's database.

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

export function applyPage(db: Database, page: SyncPage): SyncState {
  const seq = Number(getMeta(db, 'sync_seq') ?? 0);
  if (page.after !== seq) throw new Error(`sync page starts at ${page.after}, expected ${seq}`);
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
