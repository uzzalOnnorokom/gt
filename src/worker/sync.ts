import { Hono } from 'hono';
import type { OfflineLogin, SyncLinkTable, SyncPage, SyncStatus, SyncTable } from '../shared/types';
import { SYNC_TABLES } from '../shared/types';
import { type AppEnv, adminEmails, d1Time, isoTime, requireAdmin, requireUser } from './session';

// The change feed for the Android app's local database (migration 0009).
// The app sends the highest seq it has applied and gets the rows changed after it, oldest first.
// Reading is cheap on D1: the seq range uses its unique index, and only the changed rows are read.
// Every signed-in user may read it, because the app keeps the whole bank, answers included, offline.
// Students read only up to the latest seq an admin has published (migration 0010); admins read it all.
// A student whose updates an admin holds reads only up to the seq published when the hold began (migration 0015).
export const sync = new Hono<AppEnv>();
sync.use('*', requireUser);

const PUBLISHED_SEQ = '(SELECT seq FROM sync_release ORDER BY id DESC LIMIT 1)';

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
  concept: 'id, title, body, class_id, subject_id, chapter_id, created_at, updated_at',
  concept_series: 'id, title, description, class_id, created_at, updated_at',
};

// A question's, a concept's and a series' link rows travel with it: the app replaces all of them for each changed one.
// Each link table: its columns, the table it belongs to, and the column naming that row.
const LINKS = {
  question_topic: ['question_id, topic_id', 'question', 'question_id'],
  question_subject_topic: ['question_id, subject_topic_id', 'question', 'question_id'],
  question_exam_origin: ['question_id, exam_origin_id, source_url, source_locator', 'question', 'question_id'],
  question_exam_source: ['question_id, exam_origin_id, source_url, source_locator', 'question', 'question_id'],
  question_unattributed_source: ['question_id, source_url, source_locator', 'question', 'question_id'],
  concept_topic: ['concept_id, topic_id', 'concept', 'concept_id'],
  concept_question: ['concept_id, question_id', 'concept', 'concept_id'],
  concept_series_item: ['series_id, concept_id, position', 'concept_series', 'series_id'],
} as const satisfies Record<SyncLinkTable, readonly [string, SyncTable, string]>;

sync.get('/changes', async (c) => {
  const after = Math.max(0, Number.parseInt(c.req.query('after') ?? '0', 10) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(c.req.query('limit') ?? '', 10) || DEFAULT_LIMIT));
  const db = c.env.DB;

  const feed = await db.prepare(
    `SELECT table_name, row_id, seq, op FROM sync_change
     WHERE seq > ?1
       AND (?3 = 1 OR (seq <= coalesce(${PUBLISHED_SEQ}, 0)
            AND seq <= coalesce((SELECT a.sync_hold_seq FROM allowed_email AS a
                                 JOIN app_user AS u ON lower(u.email) = a.email WHERE u.id = ?4), seq)))
     ORDER BY seq LIMIT ?2`,
  ).bind(after, limit, c.get('isAdmin') ? 1 : 0, c.get('userId'))
    .all<{ table_name: SyncTable; row_id: number; seq: number; op: 'upsert' | 'delete' }>();

  const upserts = Object.fromEntries(SYNC_TABLES.map((t) => [t, [] as number[]])) as Record<SyncTable, number[]>;
  const deleted = Object.fromEntries(SYNC_TABLES.map((t) => [t, [] as number[]])) as Record<SyncTable, number[]>;
  for (const row of feed.results) (row.op === 'delete' ? deleted : upserts)[row.table_name].push(row.row_id);

  // One batch: the changed rows of each table, then the links of the changed questions and concepts.
  const tables = SYNC_TABLES.filter((t) => upserts[t].length > 0);
  const linkNames = (Object.keys(LINKS) as SyncLinkTable[]).filter((l) => upserts[LINKS[l][1]].length > 0);
  const statements = [
    ...tables.map((t) => db.prepare(
      `SELECT ${COLUMNS[t]} FROM ${t} WHERE id IN (SELECT value FROM json_each(?1)) ORDER BY id`,
    ).bind(JSON.stringify(upserts[t]))),
    ...linkNames.map((l) => db.prepare(
      `SELECT ${LINKS[l][0]} FROM ${l} WHERE ${LINKS[l][2]} IN (SELECT value FROM json_each(?1))`,
    ).bind(JSON.stringify(upserts[LINKS[l][1]]))),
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

/** until: D1 time text; counts the waiting changes made by then. */
async function status(db: D1Database, until: string | null = null): Promise<SyncStatus> {
  const row = await db.prepare(
    `SELECT r.seq, r.published_at, u.display_name AS published_by,
            (SELECT coalesce(max(seq), 0) FROM sync_change) AS latest,
            w.pending, w.oldest, w.newest, w.until_count
     FROM (SELECT 1) LEFT JOIN (SELECT * FROM sync_release ORDER BY id DESC LIMIT 1) AS r ON true
     LEFT JOIN app_user AS u ON u.id = r.published_by_user_id
     LEFT JOIN (SELECT count(*) AS pending, min(changed_at) AS oldest, max(changed_at) AS newest,
                       count(*) FILTER (WHERE changed_at <= ?1) AS until_count
                FROM sync_change WHERE seq > coalesce(${PUBLISHED_SEQ}, 0)) AS w ON true`,
  ).bind(until).first<{
    seq: number | null; published_at: string | null; published_by: string | null; latest: number;
    pending: number; oldest: string | null; newest: string | null; until_count: number;
  }>();
  return {
    publishedSeq: row!.seq ?? 0,
    publishedAt: row!.published_at && isoTime(row!.published_at),
    publishedBy: row!.published_by,
    latestSeq: row!.latest,
    pending: row!.pending,
    oldestPendingAt: row!.oldest && isoTime(row!.oldest),
    newestPendingAt: row!.newest && isoTime(row!.newest),
    pendingUntil: until === null ? null : row!.until_count,
  };
}

// Everyone who may open the app offline with a code (migration 0016), for every phone: the app checks a code
// against its hash and then acts as that user, as their last online sign-in would. Only emails someone has
// signed in with have a user id, so only those are listed. Admins are not: they open the app with Google.
sync.get('/offline-logins', async (c) => {
  const admins = adminEmails(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT a.email, a.offline_code_salt AS salt, a.offline_code_hash AS hash, u.id, u.display_name,
            (SELECT json_group_array(k.class_id) FROM allowed_email_class AS k WHERE k.email = a.email) AS classes_json,
            a.upload_enabled, a.upload_from, a.upload_to
     FROM allowed_email AS a
     JOIN app_user AS u ON u.id = (SELECT min(x.id) FROM app_user AS x WHERE lower(x.email) = a.email)
     WHERE a.offline_code_hash IS NOT NULL AND a.is_admin = 0 AND a.email NOT IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(admins)).all<any>();
  const logins: OfflineLogin[] = results.map((r) => {
    const classIds: number[] = JSON.parse(r.classes_json);
    return {
      email: r.email,
      salt: r.salt,
      hash: r.hash,
      user: {
        id: r.id,
        displayName: r.display_name,
        email: r.email,
        isAdmin: false,
        classIds: classIds.length ? classIds : null,
        // The bank menus change the site's data, which needs a Google sign-in.
        menus: [],
        resultUpload: r.upload_enabled === 1
          ? { from: r.upload_from && isoTime(r.upload_from), to: r.upload_to && isoTime(r.upload_to) } : null,
      },
    };
  });
  return c.json(logins);
});

// What students' apps would get now, and how many changed rows wait for the next publish.
// ?until=<ISO time> also counts the waiting changes made by then.
sync.get('/status', requireAdmin, async (c) => c.json(await status(c.env.DB, d1Time(c.req.query('until'), true))));

// Lets students' apps download the changes made so far, or with {until: <ISO time>} only those made by then.
// seq grows with time, so "made by then" is everything up to one seq. A row changed again after that time
// keeps waiting with its newer change, and students keep the version they have.
sync.post('/publish', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const until = body?.until == null ? null : d1Time(body.until, true);
  if (body?.until != null && !until) return c.json({ error: 'invalid' }, 400);
  await c.env.DB.prepare(
    `INSERT INTO sync_release (seq, published_by_user_id)
     SELECT max(coalesce(${PUBLISHED_SEQ}, 0), coalesce(max(seq), 0)), ?1 FROM sync_change
     WHERE ?2 IS NULL OR changed_at <= ?2
     -- Nothing new to publish: keep the last release.
     HAVING max(coalesce(${PUBLISHED_SEQ}, 0), coalesce(max(seq), 0)) > coalesce(${PUBLISHED_SEQ}, 0)`,
  ).bind(c.get('userId'), until).run();
  return c.json(await status(c.env.DB));
});
