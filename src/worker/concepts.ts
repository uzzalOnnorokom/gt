import { Hono, type Context } from 'hono';
import type {
  ConceptDetail,
  ConceptDraftCheck,
  ConceptDraftRow,
  ConceptDraftSaveResult,
  ConceptInput,
  ConceptPage,
  ConceptSeriesDetail,
  ConceptSeriesInput,
  ConceptSeriesSummary,
  ConceptSummary,
  ConceptsPrint,
  DraftSeries,
  SeriesPrint,
  ImportNote,
  PrintConcept,
} from '../shared/types';
import { shownExplanation } from '../shared/types';
import { errorText, isInt, routeId, text } from './bank';
import { closest } from './drafts';
import { lookupStatements } from './imports';
import { dropUnusedMedia, mediaKeysIn, removedMedia } from './media';
import { type AppEnv, classScope, hasMenu, inScope, isoTime, mayUseClass, requireUser } from './session';

// Concepts (migration 0014). `concepts` lets everyone signed in read the concepts of their classes, at
// /api/concepts; `conceptAdmin` changes them, under the bank router, whose middleware requires the Concept menu.
export const concepts = new Hono<AppEnv>();
concepts.use('*', requireUser);
export const conceptAdmin = new Hono<AppEnv>();

const PAGE_SIZE = 20;
const MAX_BODY = 20000;
const MAX_QUESTIONS = 500;
// Small requests keep each one inside the Free plan's 10 ms of CPU.
const MAX_DRAFTS_CHECK = 50;
const MAX_DRAFTS_SAVE = 25;

const idList = (value: unknown, max: number) =>
  Array.isArray(value) && value.length <= max && value.every((x) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set(value as number[])] : null;

const SUMMARY_COLUMNS = `
  c.id, c.title, c.class_id, c.updated_at, k.name AS class_name, s.name AS subject_name, h.name AS chapter_name,
  (SELECT json_group_array(t.name) FROM concept_topic AS ct JOIN topic AS t ON t.id = ct.topic_id
   WHERE ct.concept_id = c.id) AS tags_json,
  (SELECT count(*) FROM concept_question AS cq JOIN question AS q ON q.id = cq.question_id
   WHERE cq.concept_id = c.id AND q.archived_at IS NULL) AS question_count,
  (SELECT count(*) FROM concept_question AS cq JOIN question AS q ON q.id = cq.question_id
   WHERE cq.concept_id = c.id AND q.archived_at IS NULL AND q.question_type = 'mcq') AS mcq_count`;
const SUMMARY_FROM = `
  FROM concept AS c
  JOIN class AS k ON k.id = c.class_id
  LEFT JOIN subject AS s ON s.id = c.subject_id
  LEFT JOIN chapter AS h ON h.id = c.chapter_id`;

const toSummary = (r: any): ConceptSummary => ({
  id: r.id,
  title: r.title,
  classId: r.class_id,
  className: r.class_name,
  subjectName: r.subject_name,
  chapterName: r.chapter_name,
  tags: JSON.parse(r.tags_json),
  questionCount: r.question_count,
  mcqCount: r.mcq_count,
  updatedAt: isoTime(r.updated_at.slice(0, 19)),
});

// ?class=&subject=&chapter=&tag=&search=&page=&size=, each optional; size up to 500, for pickers.
// The most recently changed concepts come first.
concepts.get('/', async (c) => {
  const query = c.req.query();
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const size = Math.min(500, Math.max(1, Number.parseInt(query.size ?? '', 10) || PAGE_SIZE));
  const number = (value: string | undefined) => Number.parseInt(value ?? '0', 10) || 0;
  const where = `
    WHERE ${inScope('c.class_id', '?1')}
      AND (?2 = 0 OR c.class_id = ?2) AND (?3 = 0 OR c.subject_id = ?3) AND (?4 = 0 OR c.chapter_id = ?4)
      AND (?5 = 0 OR EXISTS (SELECT 1 FROM concept_topic AS ct WHERE ct.concept_id = c.id AND ct.topic_id = ?5))
      AND (?6 = '' OR instr(lower(c.title), lower(?6)) > 0 OR instr(lower(c.body), lower(?6)) > 0)`;
  const params = [
    await classScope(c), number(query.class), number(query.subject), number(query.chapter), number(query.tag),
    (query.search ?? '').trim().slice(0, 200),
  ];
  const db = c.env.DB;
  const [rows, count] = await db.batch<any>([
    db.prepare(`SELECT ${SUMMARY_COLUMNS} ${SUMMARY_FROM} ${where}
                ORDER BY c.updated_at DESC, c.id DESC LIMIT ?7 OFFSET ?8`)
      .bind(...params, size, (page - 1) * size),
    db.prepare(`SELECT count(*) AS n FROM concept AS c ${where}`).bind(...params),
  ]);
  const body: ConceptPage = { items: rows.results.map(toSummary), total: count.results[0].n, page, pageSize: size };
  return c.json(body);
});

// Concept series (migration 0018): concepts of one class in a set order. ?2 is the reader, for what they have read.
const SERIES_COLUMNS = `
  s.id, s.title, s.description, s.class_id, k.name AS class_name,
  (SELECT count(*) FROM concept_series_item AS i WHERE i.series_id = s.id) AS concept_count,
  (SELECT count(*) FROM concept_series_item AS i JOIN concept_read AS r ON r.concept_id = i.concept_id AND r.user_id = ?2
   WHERE i.series_id = s.id) AS read_count,
  (SELECT count(DISTINCT q.id) FROM concept_series_item AS i JOIN concept_question AS cq ON cq.concept_id = i.concept_id
   JOIN question AS q ON q.id = cq.question_id AND q.archived_at IS NULL AND q.question_type = 'mcq'
   WHERE i.series_id = s.id) AS mcq_count`;

const toSeries = (r: any): ConceptSeriesSummary => ({
  id: r.id,
  title: r.title,
  description: r.description,
  classId: r.class_id,
  className: r.class_name,
  conceptCount: r.concept_count,
  readCount: r.read_count,
  mcqCount: r.mcq_count,
});

// Every series of the user's classes, or of one with ?class=; few enough for one list.
concepts.get('/series', async (c) => {
  const classId = Number.parseInt(c.req.query('class') ?? '0', 10) || 0;
  const { results } = await c.env.DB.prepare(
    `SELECT ${SERIES_COLUMNS} FROM concept_series AS s JOIN class AS k ON k.id = s.class_id
     WHERE ${inScope('s.class_id', '?1')} AND (?3 = 0 OR s.class_id = ?3)
     ORDER BY k.name, s.title`,
  ).bind(await classScope(c), c.get('userId'), classId).all<any>();
  return c.json(results.map(toSeries));
});

concepts.get('/series/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [series, items] = await db.batch<any>([
    db.prepare(`SELECT ${SERIES_COLUMNS} FROM concept_series AS s JOIN class AS k ON k.id = s.class_id WHERE s.id = ?1`)
      .bind(id, c.get('userId')),
    db.prepare(
      `SELECT c.id, c.title, i.position,
              EXISTS (SELECT 1 FROM concept_read AS r WHERE r.concept_id = c.id AND r.user_id = ?2) AS is_read,
              (SELECT count(*) FROM concept_question AS cq JOIN question AS q ON q.id = cq.question_id
               WHERE cq.concept_id = c.id AND q.archived_at IS NULL) AS question_count
       FROM concept_series_item AS i JOIN concept AS c ON c.id = i.concept_id
       WHERE i.series_id = ?1 ORDER BY i.position, c.id`,
    ).bind(id, c.get('userId')),
  ]);
  const r = series.results[0];
  if (!r || !await mayUseClass(c, r.class_id)) return c.json({ error: 'not_found' }, 404);
  const detail: ConceptSeriesDetail = {
    ...toSeries(r),
    concepts: items.results.map((x) => ({
      id: x.id, title: x.title, position: x.position, read: x.is_read === 1, questionCount: x.question_count,
    })),
  };
  return c.json(detail);
});

/** Concepts for print, each with its questions (rows that carry concept_id) when the user may see them. */
const printConcepts = (rows: any[], questions: any[], withQuestions: boolean): PrintConcept[] => rows.map((x) => ({
  id: x.id,
  title: x.title,
  body: x.body,
  position: x.position,
  questions: withQuestions
    ? questions.filter((q) => q.concept_id === x.id).map((q) => ({
      id: q.id, type: q.question_type, prompt: q.prompt, options: q.options_json && JSON.parse(q.options_json),
      answer: q.answer, explanation: shownExplanation(q.explanation),
    }))
    : null,
}));

const PRINT_QUESTION_COLUMNS = 'cq.concept_id, q.id, q.question_type, q.prompt, q.options_json, q.answer, q.explanation';

// A series for print (PDF): each concept's text in order, and its questions with their answers for users who
// may see the bank's questions, as on a concept's page.
concepts.get('/series/:id/print', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const withQuestions = hasMenu(c, 'questions', 'concepts');
  const [series, items, questions] = await db.batch<any>([
    db.prepare(`SELECT ${SERIES_COLUMNS} FROM concept_series AS s JOIN class AS k ON k.id = s.class_id WHERE s.id = ?1`)
      .bind(id, c.get('userId')),
    db.prepare(
      `SELECT c.id, c.title, c.body, i.position FROM concept_series_item AS i JOIN concept AS c ON c.id = i.concept_id
       WHERE i.series_id = ?1 ORDER BY i.position, c.id`,
    ).bind(id),
    db.prepare(
      `SELECT ${PRINT_QUESTION_COLUMNS}
       FROM concept_series_item AS i
       JOIN concept_question AS cq ON cq.concept_id = i.concept_id
       JOIN question AS q ON q.id = cq.question_id AND q.archived_at IS NULL
       WHERE i.series_id = ?1 AND ?2 = 1 ORDER BY i.position, q.id`,
    ).bind(id, withQuestions ? 1 : 0),
  ]);
  const r = series.results[0];
  if (!r || !await mayUseClass(c, r.class_id)) return c.json({ error: 'not_found' }, 404);
  const body: SeriesPrint = { ...toSeries(r), concepts: printConcepts(items.results, questions.results, withQuestions) };
  return c.json(body);
});

// One concept for print (PDF), with its questions as in a series' print.
concepts.get('/:id/print', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const withQuestions = hasMenu(c, 'questions', 'concepts');
  const [concept, questions] = await db.batch<any>([
    db.prepare(
      `SELECT c.id, c.title, c.body, 1 AS position, c.class_id, k.name AS class_name
       FROM concept AS c JOIN class AS k ON k.id = c.class_id WHERE c.id = ?1`,
    ).bind(id),
    db.prepare(
      `SELECT ${PRINT_QUESTION_COLUMNS} FROM concept_question AS cq
       JOIN question AS q ON q.id = cq.question_id AND q.archived_at IS NULL
       WHERE cq.concept_id = ?1 AND ?2 = 1 ORDER BY q.id`,
    ).bind(id, withQuestions ? 1 : 0),
  ]);
  const r = concept.results[0];
  if (!r || !await mayUseClass(c, r.class_id)) return c.json({ error: 'not_found' }, 404);
  const body: ConceptsPrint = {
    title: r.title, className: r.class_name, description: null,
    concepts: printConcepts([r], questions.results, withQuestions),
  };
  return c.json(body);
});

// Marks a concept read ({ read: true }) or not. In the app this stays on the phone.
concepts.post('/:id/read', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (id === null || typeof body?.read !== 'boolean') return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const row = await db.prepare('SELECT class_id FROM concept WHERE id = ?1').bind(id).first<{ class_id: number }>();
  if (!row || !await mayUseClass(c, row.class_id)) return c.json({ error: 'not_found' }, 404);
  await db.prepare(body.read
    ? 'INSERT INTO concept_read (user_id, concept_id) VALUES (?1, ?2) ON CONFLICT DO NOTHING'
    : 'DELETE FROM concept_read WHERE user_id = ?1 AND concept_id = ?2').bind(c.get('userId'), id).run();
  return c.body(null, 204);
});

concepts.get('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [concept, topics, questions, read, series, byTags, nearby] = await db.batch<any>([
    db.prepare(`SELECT ${SUMMARY_COLUMNS}, c.body, c.subject_id, c.chapter_id ${SUMMARY_FROM} WHERE c.id = ?1`).bind(id),
    db.prepare('SELECT topic_id FROM concept_topic WHERE concept_id = ?1').bind(id),
    db.prepare(
      `SELECT q.id, q.question_type, q.prompt, q.archived_at FROM concept_question AS cq
       JOIN question AS q ON q.id = cq.question_id WHERE cq.concept_id = ?1 ORDER BY q.archived_at IS NOT NULL, q.id`,
    ).bind(id),
    db.prepare('SELECT 1 FROM concept_read WHERE concept_id = ?1 AND user_id = ?2').bind(id, c.get('userId')),
    db.prepare(
      `SELECT s.id, s.title, i.position,
              (SELECT count(*) FROM concept_series_item AS x WHERE x.series_id = s.id) AS count,
              (SELECT x.concept_id FROM concept_series_item AS x WHERE x.series_id = s.id AND x.position < i.position
               ORDER BY x.position DESC LIMIT 1) AS prev_id,
              (SELECT x.concept_id FROM concept_series_item AS x WHERE x.series_id = s.id AND x.position > i.position
               ORDER BY x.position LIMIT 1) AS next_id
       FROM concept_series_item AS i JOIN concept_series AS s ON s.id = i.series_id
       WHERE i.concept_id = ?1 ORDER BY s.title`,
    ).bind(id),
    // Related: the concepts of its class sharing the most tags; without any, those of its chapter, else its subject.
    db.prepare(
      `SELECT c.id, c.title, count(*) AS shared FROM concept AS c JOIN concept_topic AS ct ON ct.concept_id = c.id
       WHERE c.class_id = (SELECT class_id FROM concept WHERE id = ?1) AND c.id <> ?1
         AND ct.topic_id IN (SELECT topic_id FROM concept_topic WHERE concept_id = ?1)
       GROUP BY c.id ORDER BY shared DESC, c.title LIMIT 5`,
    ).bind(id),
    db.prepare(
      `SELECT c.id, c.title FROM concept AS c JOIN concept AS me ON me.id = ?1
       WHERE c.class_id = me.class_id AND c.id <> me.id
         AND ((me.chapter_id IS NOT NULL AND c.chapter_id = me.chapter_id)
              OR (me.chapter_id IS NULL AND me.subject_id IS NOT NULL AND c.subject_id = me.subject_id))
       ORDER BY c.title LIMIT 5`,
    ).bind(id),
  ]);
  const r = concept.results[0];
  if (!r || !await mayUseClass(c, r.class_id)) return c.json({ error: 'not_found' }, 404);
  // The questions hold answers in the bank; students practise them in an exam instead.
  const detail: ConceptDetail = {
    ...toSummary(r),
    body: r.body,
    subjectId: r.subject_id,
    chapterId: r.chapter_id,
    topicIds: topics.results.map((t) => t.topic_id),
    questions: hasMenu(c, 'questions', 'concepts')
      ? questions.results.map((q) => ({ id: q.id, type: q.question_type, prompt: q.prompt, archived: q.archived_at !== null }))
      : null,
    read: read.results.length > 0,
    series: series.results.map((s) => ({
      id: s.id, title: s.title, position: s.position, count: s.count, prevId: s.prev_id, nextId: s.next_id,
    })),
    related: (byTags.results.length ? byTags.results : nearby.results).map((x) => ({ id: x.id, title: x.title })),
  };
  return c.json(detail);
});

/** Checks a concept from the form. Returns the cleaned input, or the problem codes the page translates. */
export function checkConcept(body: any): { input: ConceptInput; problems: [] } | { input: null; problems: string[] } {
  const problems: string[] = [];
  const title = text(body?.title, 200);
  const conceptBody = text(body?.body, MAX_BODY);
  const optional = (value: unknown) =>
    value === null || value === undefined ? null : isInt(value, 1, Number.MAX_SAFE_INTEGER) ? value : Number.NaN;
  const subjectId = optional(body?.subjectId);
  const chapterId = optional(body?.chapterId);
  if (!title) problems.push('title');
  if (!conceptBody) problems.push('body');
  if (!isInt(body?.classId, 1, Number.MAX_SAFE_INTEGER)) problems.push('class');
  if (Number.isNaN(subjectId) || Number.isNaN(chapterId) || (chapterId !== null && subjectId === null)) problems.push('chapter');
  const topicIds = idList(body?.topicIds ?? [], 100);
  const questionIds = idList(body?.questionIds ?? [], MAX_QUESTIONS);
  if (!topicIds) problems.push('topics');
  if (!questionIds) problems.push('questions');
  if (problems.length) return { input: null, problems };
  return {
    input: {
      title: title!, body: conceptBody!, classId: body.classId, subjectId: subjectId as number | null,
      chapterId: chapterId as number | null, topicIds: topicIds!, questionIds: questionIds!,
    },
    problems: [],
  };
}

/** Maps a failed write to a 4xx response; rethrows anything else. */
function writeError(c: Context<AppEnv>, error: unknown) {
  const message = errorText(error);
  if (message.includes('UNIQUE constraint failed')) return c.json({ error: 'duplicate' }, 409);
  if (message.includes('concept placement')) return c.json({ error: 'invalid_placement' }, 400);
  if (message.includes('concept series')) return c.json({ error: 'series_class' }, 400);
  if (message.includes('FOREIGN KEY constraint failed') || message.includes('CHECK constraint failed')) {
    return c.json({ error: 'invalid' }, 400);
  }
  throw error;
}

/**
 * Statements that make a concept's tags and questions match the input. conceptId is SQL bound as ?1.
 * Questions of classes outside scope are left out.
 */
function linkStatements(db: D1Database, conceptId: string, bind: unknown[], input: Pick<ConceptInput, 'topicIds' | 'questionIds'>,
  scope: string | null, topics = true) {
  const n = bind.length;
  return [
    ...(topics ? [
      db.prepare(`DELETE FROM concept_topic WHERE concept_id = ${conceptId}`).bind(...bind),
      db.prepare(`INSERT INTO concept_topic (concept_id, topic_id) SELECT ${conceptId}, value FROM json_each(?${n + 1})`)
        .bind(...bind, JSON.stringify(input.topicIds)),
    ] : []),
    db.prepare(`DELETE FROM concept_question WHERE concept_id = ${conceptId}
                AND question_id NOT IN (SELECT value FROM json_each(?${n + 1}))`).bind(...bind, JSON.stringify(input.questionIds)),
    db.prepare(
      `INSERT INTO concept_question (concept_id, question_id)
       SELECT ${conceptId}, q.id FROM question AS q
       WHERE q.id IN (SELECT value FROM json_each(?${n + 1})) AND ${inScope('q.class_id', `?${n + 2}`)}
       ON CONFLICT DO NOTHING`,
    ).bind(...bind, JSON.stringify(input.questionIds), scope),
  ];
}

const BY_TITLE = '(SELECT id FROM concept WHERE class_id = ?1 AND title = ?2)';

function insertStatements(db: D1Database, input: ConceptInput, scope: string | null) {
  return [
    db.prepare(`INSERT INTO concept (title, body, class_id, subject_id, chapter_id) VALUES (?2, ?3, ?1, ?4, ?5)`)
      .bind(input.classId, input.title, input.body, input.subjectId, input.chapterId),
    ...linkStatements(db, BY_TITLE, [input.classId, input.title], input, scope),
  ];
}

/** Checks a series from its form. */
function checkSeries(body: any): ConceptSeriesInput | null {
  const title = text(body?.title, 200);
  const description = body?.description === null || body?.description === undefined || body.description === ''
    ? null : text(body.description, 2000);
  const conceptIds = idList(body?.conceptIds ?? [], MAX_QUESTIONS);
  if (!title || description === undefined || (body?.description && !description)
      || !isInt(body?.classId, 1, Number.MAX_SAFE_INTEGER) || !conceptIds) return null;
  return { title, description, classId: body.classId, conceptIds };
}

/** Puts concepts at the end of a series, in order; ones already in it keep their place. seriesId is SQL bound as ?1. */
const appendStatement = (db: D1Database, seriesId: string, bind: unknown[], conceptIds: number[]) =>
  db.prepare(
    `INSERT INTO concept_series_item (series_id, concept_id, position)
     SELECT ${seriesId}, value,
            (SELECT coalesce(max(position), 0) FROM concept_series_item WHERE series_id = ${seriesId}) + key + 1
     FROM json_each(?${bind.length + 1})
     WHERE value NOT IN (SELECT concept_id FROM concept_series_item WHERE series_id = ${seriesId})
     ON CONFLICT DO NOTHING`,
  ).bind(...bind, JSON.stringify(conceptIds));

/** The series' class, if it exists and the user may work on it. */
async function ownSeriesClass(c: Context<AppEnv>, id: number) {
  const row = await c.env.DB.prepare('SELECT class_id FROM concept_series WHERE id = ?1').bind(id).first<{ class_id: number }>();
  return row && (await mayUseClass(c, row.class_id)) ? row.class_id : null;
}

const SERIES_BY_TITLE = '(SELECT id FROM concept_series WHERE class_id = ?1 AND title = ?2)';

conceptAdmin.post('/series', async (c) => {
  const input = checkSeries(await c.req.json().catch(() => null));
  if (!input) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, input.classId)) return c.json({ error: 'class_scope' }, 403);
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare('INSERT INTO concept_series (title, description, class_id) VALUES (?2, ?3, ?1)')
        .bind(input.classId, input.title, input.description),
      appendStatement(db, SERIES_BY_TITLE, [input.classId, input.title], input.conceptIds),
    ]);
  } catch (error) {
    return writeError(c, error);
  }
  const row = await db.prepare(SERIES_BY_TITLE.slice(1, -1)).bind(input.classId, input.title).first<{ id: number }>();
  return c.json({ id: row!.id }, 201);
});

// Replaces the series' details and its whole order.
conceptAdmin.put('/series/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const input = checkSeries(await c.req.json().catch(() => null));
  if (id === null || await ownSeriesClass(c, id) === null) return c.json({ error: 'not_found' }, 404);
  if (!input) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, input.classId)) return c.json({ error: 'class_scope' }, 403);
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare('DELETE FROM concept_series_item WHERE series_id = ?1').bind(id),
      db.prepare('UPDATE concept_series SET title = ?2, description = ?3, class_id = ?4 WHERE id = ?1')
        .bind(id, input.title, input.description, input.classId),
      appendStatement(db, '?1', [id], input.conceptIds),
    ]);
  } catch (error) {
    return writeError(c, error);
  }
  return c.body(null, 204);
});

conceptAdmin.delete('/series/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null || await ownSeriesClass(c, id) === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  // Items first, so the feed's last word on the series is its delete. The concepts stay.
  await db.batch([
    db.prepare('DELETE FROM concept_series_item WHERE series_id = ?1').bind(id),
    db.prepare('DELETE FROM concept_series WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

conceptAdmin.post('/', async (c) => {
  const { input } = checkConcept(await c.req.json().catch(() => null));
  if (!input) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, input.classId)) return c.json({ error: 'class_scope' }, 403);
  const db = c.env.DB;
  try {
    await db.batch(insertStatements(db, input, await classScope(c)));
  } catch (error) {
    return writeError(c, error);
  }
  const row = await db.prepare(`SELECT id FROM concept WHERE class_id = ?1 AND title = ?2`).bind(input.classId, input.title)
    .first<{ id: number }>();
  return c.json({ id: row!.id }, 201);
});

/** The concept's class, if it exists and the user may work on it. */
async function ownClass(c: Context<AppEnv>, id: number) {
  const row = await c.env.DB.prepare('SELECT class_id FROM concept WHERE id = ?1').bind(id).first<{ class_id: number }>();
  return row && (await mayUseClass(c, row.class_id)) ? row.class_id : null;
}

conceptAdmin.put('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const { input } = checkConcept(await c.req.json().catch(() => null));
  if (id === null || await ownClass(c, id) === null) return c.json({ error: 'not_found' }, 404);
  if (!input) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, input.classId)) return c.json({ error: 'class_scope' }, 403);
  const db = c.env.DB;
  const before = await db.prepare('SELECT body FROM concept WHERE id = ?1').bind(id).first<{ body: string }>();
  try {
    await db.batch([
      db.prepare(`UPDATE concept SET title = ?2, body = ?3, class_id = ?4, subject_id = ?5, chapter_id = ?6 WHERE id = ?1`)
        .bind(id, input.title, input.body, input.classId, input.subjectId, input.chapterId),
      ...linkStatements(db, '?1', [id], input, await classScope(c)),
    ]);
  } catch (error) {
    return writeError(c, error);
  }
  await dropUnusedMedia(c.env, removedMedia(mediaKeysIn(before?.body), mediaKeysIn(input.body)));
  return c.body(null, 204);
});

// Replaces only the linked questions, so the concept's page can add and remove them without the rest.
conceptAdmin.put('/:id/questions', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  const questionIds = idList(body?.questionIds, MAX_QUESTIONS);
  if (id === null || await ownClass(c, id) === null) return c.json({ error: 'not_found' }, 404);
  if (!questionIds) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  await db.batch(linkStatements(db, '?1', [id], { topicIds: [], questionIds }, await classScope(c), false));
  return c.body(null, 204);
});

conceptAdmin.delete('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null || await ownClass(c, id) === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const before = await db.prepare('SELECT body FROM concept WHERE id = ?1').bind(id).first<{ body: string }>();
  // Links first, so the feed's last word on the concept is its delete.
  await db.batch([
    db.prepare('DELETE FROM concept_topic WHERE concept_id = ?1').bind(id),
    db.prepare('DELETE FROM concept_question WHERE concept_id = ?1').bind(id),
    db.prepare('DELETE FROM concept_series_item WHERE concept_id = ?1').bind(id),
    db.prepare('DELETE FROM concept_read WHERE concept_id = ?1').bind(id),
    db.prepare('DELETE FROM concept WHERE id = ?1').bind(id),
  ]);
  await dropUnusedMedia(c.env, mediaKeysIn(before?.body));
  return c.body(null, 204);
});

// Concepts written in markup on the Add concepts page. Like question drafts, every name must already exist,
// and an unknown one stops that concept with the closest existing name suggested.

type PreparedConcept = { row: ConceptDraftRow; input: ConceptInput | null; problems: string[]; notes: ImportNote[] };

async function prepareConcepts(c: Context<AppEnv>, rows: ConceptDraftRow[]): Promise<PreparedConcept[]> {
  const db = c.env.DB;
  const [topics, , classes, subjects, chapters] = await db.batch<any>(lookupStatements(db));
  const scope = await classScope(c);
  const allowed: number[] | null = scope && JSON.parse(scope);
  const classRows = classes.results.filter((k) => !allowed || allowed.includes(k.id));
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return rows.map((row) => {
    const cell = (key: string) => String(row.cells[key] ?? '').trim();
    const notes: ImportNote[] = [];
    const unknown = (code: ImportNote['code'], value: string, pool: string[]) => {
      const suggestion = closest(value, pool);
      notes.push(suggestion ? { code, value, suggestion } : { code, value });
    };
    let classId = 0;
    let subjectId: number | null = null;
    let chapterId: number | null = null;
    if (!cell('class')) notes.push({ code: 'missing_class', value: '' });
    else {
      classId = classRows.find((k) => same(k.name, cell('class')))?.id ?? 0;
      if (!classId) unknown('unknown_class', cell('class'), classRows.map((k) => k.name));
    }
    if (classId && cell('subject')) {
      const pool = subjects.results.filter((s) => s.class_id === classId);
      subjectId = pool.find((s) => same(s.name, cell('subject')))?.id ?? null;
      if (!subjectId) unknown('unknown_subject', cell('subject'), pool.map((s) => s.name));
    }
    if (subjectId && cell('chapter')) {
      const pool = chapters.results.filter((h) => h.subject_id === subjectId);
      chapterId = pool.find((h) => same(h.name, cell('chapter')))?.id ?? null;
      if (!chapterId) unknown('unknown_chapter', cell('chapter'), pool.map((h) => h.name));
    }
    const topicIds: number[] = [];
    for (const name of cell('tags').split(/[,;|\n]/).map((x) => x.trim()).filter(Boolean)) {
      const id = topics.results.find((t) => same(t.slug, name) || same(t.name, name))?.id;
      if (id) topicIds.push(id);
      else unknown('unknown_topic', name, topics.results.flatMap((t) => [t.slug, t.name]));
    }
    const checked = checkConcept({
      title: cell('title'), body: cell('body'), classId: classId || null, subjectId, chapterId, topicIds, questionIds: [],
    });
    // A missing or unknown class is already a note; the form's own 'class' problem would repeat it.
    const problems = checked.problems.filter((p) => p !== 'class' || classId !== 0);
    return { row, input: checked.input, problems, notes };
  });
}

/** For each prepared concept, the existing concept of the same class and title, if any. */
async function existingConcepts(db: D1Database, prepared: PreparedConcept[]) {
  const keys = prepared.map((p) => (p.input ? [p.input.classId, p.input.title.toLowerCase()] : [0, '']));
  const { results } = await db.prepare(
    `SELECT r.key AS i, (SELECT c.id FROM concept AS c WHERE c.class_id = r.value ->> 0 AND lower(c.title) = r.value ->> 1) AS id
     FROM json_each(?1) AS r`,
  ).bind(JSON.stringify(keys)).all<{ i: number; id: number | null }>();
  const byIndex = new Map(results.map((r) => [r.i, r.id]));
  return prepared.map((_, i) => byIndex.get(i) ?? null);
}

const parseDraftRows = (body: any, max: number): ConceptDraftRow[] | null =>
  Array.isArray(body?.rows) && body.rows.length >= 1 && body.rows.length <= max
  && body.rows.every((r: any) => isInt(r?.rowNumber, 1, 100000) && r.cells && typeof r.cells === 'object')
    ? body.rows : null;

conceptAdmin.post('/drafts/check', async (c) => {
  const rows = parseDraftRows(await c.req.json().catch(() => null), MAX_DRAFTS_CHECK);
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const prepared = await prepareConcepts(c, rows);
  const existing = await existingConcepts(c.env.DB, prepared);
  const body: ConceptDraftCheck[] = prepared.map((p, i) => ({
    rowNumber: p.row.rowNumber, notes: p.notes, problems: p.problems, duplicateOf: existing[i],
  }));
  return c.json(body);
});

const parseDraftSeries = (value: any): DraftSeries | null | undefined => {
  if (value === undefined || value === null) return null;
  if (isInt(value?.id, 1, Number.MAX_SAFE_INTEGER)) return { id: value.id };
  const title = text(value?.title, 200);
  return title ? { title } : undefined;
};

conceptAdmin.post('/drafts/save', async (c) => {
  const body = await c.req.json().catch(() => null);
  const rows = parseDraftRows(body, MAX_DRAFTS_SAVE);
  const wantSeries = parseDraftSeries(body?.series);
  if (!rows || wantSeries === undefined) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const prepared = await prepareConcepts(c, rows);
  const existing = await existingConcepts(db, prepared);
  const scope = await classScope(c);
  const result: ConceptDraftSaveResult = { saved: [], skipped: [] };
  const seen = new Set<string>();
  const toSave: PreparedConcept[] = [];
  const statements: D1PreparedStatement[] = [];
  prepared.forEach((p, i) => {
    const rowNumber = p.row.rowNumber;
    const key = p.input && `${p.input.classId}:${p.input.title.toLowerCase()}`;
    if (p.notes.length) result.skipped.push({ rowNumber, reason: 'unknown_name' });
    else if (!p.input || !key) result.skipped.push({ rowNumber, reason: 'problems' });
    else if (existing[i] !== null || seen.has(key)) result.skipped.push({ rowNumber, reason: 'duplicate' });
    else {
      seen.add(key);
      toSave.push(p);
      statements.push(...insertStatements(db, p.input, scope));
    }
  });
  if (statements.length) {
    try {
      await db.batch(statements);
    } catch (error) {
      console.error('Saving concepts failed', error);
      return c.json({ error: 'save_failed' }, 409);
    }
    for (const p of toSave) {
      const row = await db.prepare('SELECT id FROM concept WHERE class_id = ?1 AND title = ?2')
        .bind(p.input!.classId, p.input!.title).first<{ id: number }>();
      result.saved.push({ rowNumber: p.row.rowNumber, conceptId: row!.id });
    }
  }
  if (wantSeries) {
    // The series takes the pasted concepts in their order: the ones just saved, and ones that were already there.
    const savedIds = new Map(result.saved.map((s) => [s.rowNumber, s.conceptId]));
    const ordered = prepared.map((p, i) => ({ id: savedIds.get(p.row.rowNumber) ?? existing[i], classId: p.input?.classId }))
      .filter((x): x is { id: number; classId: number } => x.id !== null && x.id !== undefined && x.classId !== undefined);
    let seriesId: number | null = null;
    let classId: number | null = null;
    if ('id' in wantSeries) {
      classId = await ownSeriesClass(c, wantSeries.id);
      if (classId !== null) seriesId = wantSeries.id;
    } else if (ordered.length) {
      // A new series in the class of the first concept; one of the same title there is added to instead.
      classId = ordered[0].classId;
      await db.prepare('INSERT INTO concept_series (title, class_id) VALUES (?2, ?1) ON CONFLICT DO NOTHING')
        .bind(classId, wantSeries.title).run();
      seriesId = (await db.prepare(SERIES_BY_TITLE.slice(1, -1)).bind(classId, wantSeries.title).first<{ id: number }>())!.id;
    }
    if (seriesId !== null) {
      const ids = ordered.filter((x) => x.classId === classId).map((x) => x.id);
      if (ids.length) await db.batch([appendStatement(db, '?1', [seriesId], [...new Set(ids)])]);
      result.seriesId = seriesId;
    }
  }
  return c.json(result);
});
