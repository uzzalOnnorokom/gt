import { Hono } from 'hono';
import type { SyncPage, SyncTable } from '../shared/types';
import { SYNC_TABLES } from '../shared/types';
import { type AppEnv, requireUser } from './session';

// The change feed for the Android app's local database (migration 0009).
// The app sends the highest seq it has applied and gets the rows changed after it, oldest first.
// Reading is cheap on D1: the seq range uses its unique index, and only the changed rows are read.
// Every signed-in user may read it, because the app keeps the whole bank, answers included, offline.
export const sync = new Hono<AppEnv>();
sync.use('*', requireUser);

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

// The columns each synced table sends; the app's local tables use the same names.
const COLUMNS: Record<SyncTable, string> = {
  class: 'id, name, position, updated_at',
  subject: 'id, class_id, name, position, updated_at',
  chapter: 'id, subject_id, name, position, updated_at',
  topic: 'id, slug, name, category, updated_at',
  subject_topic: 'id, subject_id, name, position, updated_at',
  exam_origin: 'id, exam_key, exam_year, organization_name, exam_title, exam_date, source_url, updated_at',
  question: `id, question_type, prompt, options_json, answer, explanation, answer_origin, answer_source_url,
             class_id, subject_id, chapter_id, archived_at, updated_at`,
};

// A question's link rows travel with it: the app replaces all of them for each changed question.
const LINKS = {
  question_topic: 'question_id, topic_id',
  question_subject_topic: 'question_id, subject_topic_id',
  question_exam_origin: 'question_id, exam_origin_id, source_url, source_locator',
  question_exam_source: 'question_id, exam_origin_id, source_url, source_locator',
  question_unattributed_source: 'question_id, source_url, source_locator',
} as const;

sync.get('/changes', async (c) => {
  const after = Math.max(0, Number.parseInt(c.req.query('after') ?? '0', 10) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(c.req.query('limit') ?? '', 10) || DEFAULT_LIMIT));
  const db = c.env.DB;

  const feed = await db.prepare(
    'SELECT table_name, row_id, seq, op FROM sync_change WHERE seq > ?1 ORDER BY seq LIMIT ?2',
  ).bind(after, limit).all<{ table_name: SyncTable; row_id: number; seq: number; op: 'upsert' | 'delete' }>();

  const upserts = Object.fromEntries(SYNC_TABLES.map((t) => [t, [] as number[]])) as Record<SyncTable, number[]>;
  const deleted = Object.fromEntries(SYNC_TABLES.map((t) => [t, [] as number[]])) as Record<SyncTable, number[]>;
  for (const row of feed.results) (row.op === 'delete' ? deleted : upserts)[row.table_name].push(row.row_id);

  // One batch: the changed rows of each table, then the links of the changed questions.
  const tables = SYNC_TABLES.filter((t) => upserts[t].length > 0);
  const questionIds = JSON.stringify(upserts.question);
  const linkNames = upserts.question.length ? (Object.keys(LINKS) as (keyof typeof LINKS)[]) : [];
  const statements = [
    ...tables.map((t) => db.prepare(
      `SELECT ${COLUMNS[t]} FROM ${t} WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY id`,
    ).bind(JSON.stringify(upserts[t]))),
    ...linkNames.map((l) => db.prepare(
      `SELECT ${LINKS[l]} FROM ${l} WHERE question_id IN (SELECT value FROM json_each(?1))`,
    ).bind(questionIds)),
  ];
  if (after === 0) {
    statements.push(db.prepare('SELECT id, slug, name, question_count, duration_seconds, is_default FROM exam_time_preset'));
  }
  const results = statements.length ? await db.batch<Record<string, unknown>>(statements) : [];

  const rows = Object.fromEntries(SYNC_TABLES.map((t) => [t, []])) as unknown as SyncPage['rows'];
  tables.forEach((t, i) => {
    rows[t] = results[i].results;
  });
  const links = Object.fromEntries(Object.keys(LINKS).map((l) => [l, []])) as unknown as SyncPage['links'];
  linkNames.forEach((l, i) => {
    links[l] = results[tables.length + i].results;
  });

  const last = feed.results[feed.results.length - 1];
  const body: SyncPage = {
    after,
    next: last ? last.seq : after,
    more: feed.results.length === limit,
    rows,
    links,
    deleted,
    presets: after === 0 ? results[results.length - 1].results : null,
  };
  return c.json(body);
});
