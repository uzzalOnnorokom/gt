import { Hono } from 'hono';
import type {
  BankSource,
  BankTopic,
  PrintQuestionPage,
  QuestionDetail,
  QuestionInput,
  QuestionPage,
  QuestionProblem,
  SourceInput,
} from '../shared/types';
import { BANK_MENUS, type BankMenu, NO_EXPLANATION, shownExplanation, TOPIC_CATEGORIES, type TopicCategory } from '../shared/types';
import { dropUnusedMedia, mediaKeysIn, removedMedia } from './media';
import { type AppEnv, classScope, hasMenu, inScope, mayUseClass, requireUser } from './session';

// The bank shows answers, so only admins, and users an admin gave a bank menu, may read or change it.
// The one exception is reading the class tree, which anyone signed in needs to build an exam; it holds
// names and counts only. A user limited to some classes works on those classes only.
// Questions are archived, never deleted, so past attempts keep them and a later
// sync from the local bank (matched on question_hash) does not bring them back.
export const bank = new Hono<AppEnv>();
bank.use('*', requireUser);
bank.use('*', async (c, next) => {
  const menus = menusFor(c.req.method, c.req.path.replace(/^\/api\/bank/, ''));
  if (menus === 'anyone') return next();
  return hasMenu(c, ...menus) ? next() : c.json({ error: 'forbidden' }, 403);
});

/**
 * The menus whose users may make a request. Lists that other pages pick from (tags, source exams) need any
 * bank menu; a tag may also be made on a question's page; a subject's page adds its chapters and topics.
 * A question's own concepts (PUT /questions/:id/concepts) go with the Questions menu.
 */
function menusFor(method: string, path: string): BankMenu[] | 'anyone' {
  const section = path.split('/')[1] ?? '';
  const reading = method === 'GET';
  switch (section) {
    case 'classes': return reading ? 'anyone' : ['classes'];
    case 'subjects':
    // The Passages menu makes the chapters (papers) its passages name.
    case 'chapters': return method === 'POST' ? ['subjects', 'passages'] : ['subjects'];
    // The Passages menu makes the topics its passages name.
    case 'subject-topics': return method === 'POST' ? ['subjects', 'subject-topics', 'passages'] : ['subjects', 'subject-topics'];
    case 'topics': return reading ? [...BANK_MENUS] : method === 'POST' ? ['topics', 'questions'] : ['topics'];
    case 'sources': return reading ? [...BANK_MENUS] : ['sources'];
    // The Concept menu searches questions to link; the list shows no answers.
    case 'questions': return method === 'GET' && path === '/questions' ? ['questions', 'concepts'] : ['questions'];
    case 'imports':
    case 'drafts': return ['add'];
    case 'concepts': return ['concepts'];
    case 'passages': return ['passages'];
    // Pictures go into questions (Questions, Add questions) and concepts.
    case 'media': return ['questions', 'add', 'concepts', 'passages'];
    default: return [];
  }
}

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export const routeId = (value: string) => (/^\d+$/.test(value) ? Number(value) : null);
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
export const isUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\/\S+$/.test(value.trim()) && value.length <= 2000;
/** A source exam's link, or a question's link to it: optional (empty), or a web address. */
export const optionalUrl = (value: unknown): value is string => value === '' || isUrl(value);
export const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

export const slugify = (value: string) =>
  value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

/** The identity the local importer (import.mjs) gives a question. */
async function questionHash(type: string, prompt: string, options: string[] | null, literal = false, orderedChoices = false) {
  const normalize = (value: string) => {
    const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim();
    return literal ? text : text.replace(/\s+/gu, ' ').toLowerCase();
  };
  const normalizedOptions = options ? options.map(normalize) : [];
  if (!orderedChoices) normalizedOptions.sort();
  const data = new TextEncoder().encode(JSON.stringify([type, literal, orderedChoices, normalize(prompt), normalizedOptions]));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hashes under every importer setting, so a code question imported with literal: true is still found. */
export const identityHashes = (type: string, prompt: string, options: string[] | null) =>
  Promise.all([[false, false], [true, false], [false, true], [true, true]]
    .map(([literal, ordered]) => questionHash(type, prompt, options, literal, ordered)));

/** Maps a constraint failure to a 4xx response; rethrows anything else. */
export function constraintError(error: unknown) {
  const message = errorText(error);
  if (message.includes('UNIQUE constraint failed')) return { error: 'duplicate', status: 409 as const };
  if (message.includes('CHECK constraint failed') || message.includes('FOREIGN KEY constraint failed')) {
    return { error: 'invalid', status: 400 as const };
  }
  // Raised by trg_question_placement_*: a subject outside the class, or a chapter outside the subject.
  if (message.includes("question's class") || message.includes("question's subject") || message.includes('needs a class')) {
    return { error: 'invalid_placement', status: 400 as const };
  }
  throw error;
}

// Topics

bank.get('/topics', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.slug, t.name, t.category,
            count(q.id) AS question_count,
            count(q.id) FILTER (WHERE q.question_type = 'mcq') AS mcq_count,
            (SELECT count(*) FROM exam_topic_filter AS f WHERE f.topic_id = t.id) AS exam_count
     FROM topic AS t
     LEFT JOIN question_topic AS qt ON qt.topic_id = t.id
     LEFT JOIN question AS q ON q.id = qt.question_id AND q.archived_at IS NULL
     GROUP BY t.id ORDER BY t.name`,
  ).all<any>();
  const topics: BankTopic[] = results.map((t) => ({
    id: t.id, slug: t.slug, name: t.name, category: t.category,
    questionCount: t.question_count, mcqCount: t.mcq_count, examCount: t.exam_count,
  }));
  return c.json(topics);
});

// A missing category means custom on create, so a tag made inline on a question needs none,
// and "keep the current one" (null) on update.
function parseTopic(body: any, creating: boolean) {
  const name = text(body?.name, 120);
  if (!name) return null;
  const category: TopicCategory | null = body.category ?? (creating ? 'custom' : null);
  if (category !== null && !TOPIC_CATEGORIES.includes(category)) return null;
  if (!creating) return { slug: '', name, category };
  const slug = typeof body.slug === 'string' && body.slug.trim() ? body.slug.trim() : slugify(name);
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length <= 80 ? { slug, name, category } : null;
}

bank.post('/topics', async (c) => {
  const topic = parseTopic(await c.req.json().catch(() => null), true);
  if (!topic) return c.json({ error: 'invalid' }, 400);
  try {
    const row = await c.env.DB.prepare('INSERT INTO topic (slug, name, category) VALUES (?1, ?2, ?3) RETURNING id')
      .bind(topic.slug, topic.name, topic.category).first<{ id: number }>();
    return c.json({ id: row!.id }, 201);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

// The slug is the key the local bank syncs on, so only the name and category can change.
bank.put('/topics/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const topic = parseTopic(await c.req.json().catch(() => null), false);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!topic) return c.json({ error: 'invalid' }, 400);
  const { meta } = await c.env.DB.prepare('UPDATE topic SET name = ?2, category = coalesce(?3, category) WHERE id = ?1')
    .bind(id, topic.name, topic.category).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

bank.delete('/topics/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const usage = await db.prepare(
    `SELECT (SELECT count(*) FROM topic WHERE id = ?1) AS found,
            (SELECT count(*) FROM exam_topic_filter AS f JOIN exam AS e ON e.id = f.exam_id
             WHERE f.topic_id = ?1 AND e.archived_at IS NULL) AS exams`,
  ).bind(id).first<{ found: number; exams: number }>();
  if (!usage!.found) return c.json({ error: 'not_found' }, 404);
  if (usage!.exams) return c.json({ error: 'topic_in_use', exams: usage!.exams }, 409);
  await db.batch([
    // Only deleted exams can still name the topic; their attempts keep their own question lists.
    db.prepare('DELETE FROM exam_topic_filter WHERE topic_id = ?1').bind(id),
    db.prepare('DELETE FROM question_topic WHERE topic_id = ?1').bind(id),
    db.prepare('DELETE FROM concept_topic WHERE topic_id = ?1').bind(id),
    db.prepare('DELETE FROM topic WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

// Source exams (exam_origin)

const toSource = (e: any): BankSource => ({
  id: e.id,
  examKey: e.exam_key,
  year: e.exam_year,
  organization: e.organization_name,
  title: e.exam_title,
  date: e.exam_date,
  sourceUrl: e.source_url,
  questionCount: e.question_count,
  mcqCount: e.mcq_count,
  updatedAt: e.updated_at,
});

const SOURCE_SELECT = `
  SELECT e.*, count(q.id) AS question_count, count(q.id) FILTER (WHERE q.question_type = 'mcq') AS mcq_count
  FROM exam_origin AS e
  LEFT JOIN question_exam_origin AS m ON m.exam_origin_id = e.id
  LEFT JOIN question AS q ON q.id = m.question_id AND q.archived_at IS NULL`;

bank.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    `${SOURCE_SELECT} GROUP BY e.id ORDER BY e.exam_year DESC, e.organization_name, e.exam_title`,
  ).all<any>();
  return c.json(results.map(toSource));
});

bank.get('/sources/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const row = await c.env.DB.prepare(`${SOURCE_SELECT} WHERE e.id = ?1 GROUP BY e.id`).bind(id).first<any>();
  return row ? c.json(toSource(row)) : c.json({ error: 'not_found' }, 404);
});

function parseSource(body: any): SourceInput | null {
  const organization = text(body?.organization, 200);
  const title = text(body?.title, 200);
  const date = body?.date === null || body?.date === '' ? null : body?.date;
  // The link is optional: an empty one is kept as ''.
  const sourceUrl = typeof body?.sourceUrl === 'string' ? body.sourceUrl.trim() : body?.sourceUrl == null ? '' : null;
  if (
    !organization || !title || !isInt(body.year, 1900, 9999) || !optionalUrl(sourceUrl)
    || !(date === null || (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date.startsWith(String(body.year))))
  ) return null;
  return { year: body.year, organization, title, date, sourceUrl };
}

bank.post('/sources', async (c) => {
  const source = parseSource(await c.req.json().catch(() => null));
  if (!source) return c.json({ error: 'invalid' }, 400);
  const examKey = slugify(`${source.organization}-${source.year}-${source.title}`) || `exam-${Date.now()}`;
  try {
    const row = await c.env.DB.prepare(
      `INSERT INTO exam_origin (exam_key, exam_year, organization_name, exam_title, exam_date, source_url)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id`,
    ).bind(examKey, source.year, source.organization, source.title, source.date, source.sourceUrl).first<{ id: number }>();
    return c.json({ id: row!.id }, 201);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

// exam_key is the sync key and stays as created.
bank.put('/sources/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const source = parseSource(await c.req.json().catch(() => null));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!source) return c.json({ error: 'invalid' }, 400);
  try {
    const { meta } = await c.env.DB.prepare(
      `UPDATE exam_origin SET exam_year = ?2, organization_name = ?3, exam_title = ?4, exam_date = ?5, source_url = ?6
       WHERE id = ?1`,
    ).bind(id, source.year, source.organization, source.title, source.date, source.sourceUrl).run();
    return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

bank.delete('/sources/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const usage = await c.env.DB.prepare(
    `SELECT (SELECT count(*) FROM exam_origin WHERE id = ?1) AS found,
            (SELECT count(*) FROM question_exam_origin WHERE exam_origin_id = ?1) AS questions,
            (SELECT count(*) FROM exam_source_filter AS f JOIN exam AS e ON e.id = f.exam_id
             WHERE f.exam_origin_id = ?1 AND e.archived_at IS NULL) AS exams`,
  ).bind(id).first<{ found: number; questions: number; exams: number }>();
  if (!usage!.found) return c.json({ error: 'not_found' }, 404);
  if (usage!.questions) return c.json({ error: 'source_has_questions', questions: usage!.questions }, 409);
  if (usage!.exams) return c.json({ error: 'source_in_use', exams: usage!.exams }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM exam_source_filter WHERE exam_origin_id = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM exam_origin WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

// Questions

/**
 * The WHERE clause and its ?1–?11 parameters for the question list filters, shared by the list and the print view.
 * scope is the classes the user may work on (see classScope).
 */
// search "#123" finds only question 123; "123" finds it and the prompts containing 123.
function questionFilter(query: Record<string, string>, scope: string | null) {
  const search = (query.search ?? '').trim().slice(0, 200);
  const type = query.type === 'mcq' || query.type === 'written' ? query.type : '';
  // topic=1,2 and source=3,-1: any listed one matches; source -1 means no known source exam.
  const ids = (value: string | undefined) =>
    [...new Set((value ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0))].slice(0, 100);
  const topics = ids(query.topic).filter((n) => n > 0);
  const sourceIds = ids(query.source);
  const sources = sourceIds.filter((n) => n > 0);
  const unknownSource = sourceIds.includes(-1) ? 1 : 0;
  const archived = query.status === 'archived' ? 1 : 0;
  // class=1, subject=2,3,-1 and chapter=4,-1: -1 means questions without a subject or chapter.
  const classId = Number.parseInt(query.class ?? '0', 10) || 0;
  const subjectIds = ids(query.subject);
  const chapterIds = ids(query.chapter);
  // stopic=5,-1: questions with any of these subject topics; -1 means questions with no topic.
  const subjectTopicIds = ids(query.stopic);
  const where = `
    WHERE (CASE WHEN ?1 GLOB '#[0-9]*' AND substr(?1, 2) NOT GLOB '*[^0-9]*'
                THEN q.id = CAST(substr(?1, 2) AS INTEGER)
                ELSE ?1 = '' OR instr(lower(q.prompt), lower(?1)) > 0
                     OR (?1 NOT GLOB '*[^0-9]*' AND q.id = CAST(?1 AS INTEGER)) END)
      AND (?7 = 0 OR q.class_id = ?7)
      AND (json_array_length(?8) = 0
           OR q.subject_id IN (SELECT value FROM json_each(?8))
           OR (-1 IN (SELECT value FROM json_each(?8)) AND q.subject_id IS NULL))
      AND (json_array_length(?9) = 0
           OR q.chapter_id IN (SELECT value FROM json_each(?9))
           OR (-1 IN (SELECT value FROM json_each(?9)) AND q.chapter_id IS NULL))
      AND (json_array_length(?10) = 0
           OR EXISTS (SELECT 1 FROM question_subject_topic AS st
                      WHERE st.question_id = q.id AND st.subject_topic_id IN (SELECT value FROM json_each(?10)))
           OR (-1 IN (SELECT value FROM json_each(?10))
               AND NOT EXISTS (SELECT 1 FROM question_subject_topic AS st WHERE st.question_id = q.id)))
      AND (?2 = '' OR q.question_type = ?2)
      AND (json_array_length(?3) = 0 OR EXISTS (
           SELECT 1 FROM question_topic AS qt
           WHERE qt.question_id = q.id AND qt.topic_id IN (SELECT value FROM json_each(?3))))
      AND ((json_array_length(?4) = 0 AND ?5 = 0)
           OR (?5 = 1 AND NOT EXISTS (SELECT 1 FROM question_exam_origin AS m WHERE m.question_id = q.id))
           OR EXISTS (SELECT 1 FROM question_exam_origin AS m
                      WHERE m.question_id = q.id AND m.exam_origin_id IN (SELECT value FROM json_each(?4))))
      AND (q.archived_at IS NOT NULL) = ?6
      AND ${inScope('q.class_id', '?11')}`;
  const params = [
    search, type, JSON.stringify(topics), JSON.stringify(sources), unknownSource, archived,
    classId, JSON.stringify(subjectIds), JSON.stringify(chapterIds), JSON.stringify(subjectTopicIds), scope,
  ];
  return { where, params };
}

bank.get('/questions', async (c) => {
  const query = c.req.query();
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  // ?size= questions per page, up to 100.
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(query.size ?? '', 10) || PAGE_SIZE));
  const { where, params } = questionFilter(query, await classScope(c));
  const [rows, count] = await c.env.DB.batch<any>([
    c.env.DB.prepare(
      `SELECT q.id, q.question_type, q.prompt, q.archived_at,
              k.name AS class_name, s.name AS subject_name, h.name AS chapter_name,
              (SELECT json_group_array(t.name) FROM question_topic AS qt
               JOIN topic AS t ON t.id = qt.topic_id WHERE qt.question_id = q.id) AS topics_json,
              (SELECT json_group_array(t.name) FROM question_subject_topic AS st
               JOIN subject_topic AS t ON t.id = st.subject_topic_id WHERE st.question_id = q.id) AS subject_topics_json,
              (SELECT count(*) FROM question_exam_origin AS m WHERE m.question_id = q.id) AS source_count
       FROM question AS q
       JOIN class AS k ON k.id = q.class_id
       LEFT JOIN subject AS s ON s.id = q.subject_id
       LEFT JOIN chapter AS h ON h.id = q.chapter_id
       ${where}
       ORDER BY q.id DESC LIMIT ?12 OFFSET ?13`,
    ).bind(...params, size, (page - 1) * size),
    c.env.DB.prepare(`SELECT count(*) AS n FROM question AS q ${where}`).bind(...params),
  ]);
  const body: QuestionPage = {
    items: rows.results.map((q) => ({
      id: q.id,
      type: q.question_type,
      prompt: q.prompt,
      className: q.class_name,
      subjectName: q.subject_name,
      chapterName: q.chapter_name,
      topics: JSON.parse(q.topics_json),
      subjectTopics: JSON.parse(q.subject_topics_json),
      sourceCount: q.source_count,
      archived: q.archived_at !== null,
    })),
    total: count.results[0].n,
    page,
    pageSize: size,
  };
  return c.json(body);
});

// Questions per printed part. A PDF holds one part, so a large filter result becomes several PDFs.
const PRINT_PART_SIZES = [50, 100, 200];

// Full questions with answers for the print (PDF) view, in book order: class, subject, chapter, then id.
// page is the part number and size the questions per part.
bank.get('/questions/print', async (c) => {
  const query = c.req.query();
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const size = Number(query.size);
  const PRINT_PAGE_SIZE = PRINT_PART_SIZES.includes(size) ? size : 100;
  const { where, params } = questionFilter(query, await classScope(c));
  const [rows, count] = await c.env.DB.batch<any>([
    c.env.DB.prepare(
      `SELECT q.id, q.question_type, q.prompt, q.options_json, q.answer, q.explanation,
              k.name AS class_name, s.name AS subject_name, h.name AS chapter_name
       FROM question AS q
       JOIN class AS k ON k.id = q.class_id
       LEFT JOIN subject AS s ON s.id = q.subject_id
       LEFT JOIN chapter AS h ON h.id = q.chapter_id
       ${where}
       ORDER BY k.position, k.id, s.id IS NULL, s.position, s.id, h.id IS NULL, h.position, h.id, q.id
       LIMIT ?12 OFFSET ?13`,
    ).bind(...params, PRINT_PAGE_SIZE, (page - 1) * PRINT_PAGE_SIZE),
    c.env.DB.prepare(`SELECT count(*) AS n FROM question AS q ${where}`).bind(...params),
  ]);
  const body: PrintQuestionPage = {
    items: rows.results.map((q) => ({
      id: q.id,
      type: q.question_type,
      prompt: q.prompt,
      options: q.options_json ? JSON.parse(q.options_json) : null,
      answer: q.answer,
      explanation: shownExplanation(q.explanation),
      className: q.class_name,
      subjectName: q.subject_name,
      chapterName: q.chapter_name,
    })),
    total: count.results[0].n,
    page,
    pageSize: PRINT_PAGE_SIZE,
  };
  return c.json(body);
});

bank.get('/questions/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [question, topics, subjectTopics, sources, others, concepts] = await db.batch<any>([
    db.prepare(
      `SELECT q.*, k.name AS class_name, s.name AS subject_name, h.name AS chapter_name,
              EXISTS (SELECT 1 FROM attempt_question WHERE question_id = q.id)
              OR EXISTS (SELECT 1 FROM exam_question WHERE question_id = q.id) AS in_use
       FROM question AS q
       JOIN class AS k ON k.id = q.class_id
       LEFT JOIN subject AS s ON s.id = q.subject_id
       LEFT JOIN chapter AS h ON h.id = q.chapter_id
       WHERE q.id = ?1`,
    ).bind(id),
    db.prepare(
      `SELECT t.id, t.slug, t.name FROM question_topic AS qt JOIN topic AS t ON t.id = qt.topic_id
       WHERE qt.question_id = ?1 ORDER BY t.name`,
    ).bind(id),
    db.prepare(
      `SELECT t.id, t.name FROM question_subject_topic AS st JOIN subject_topic AS t ON t.id = st.subject_topic_id
       WHERE st.question_id = ?1 ORDER BY t.position, t.name`,
    ).bind(id),
    db.prepare(
      `SELECT m.exam_origin_id, m.source_url, m.source_locator, e.exam_year, e.organization_name, e.exam_title
       FROM question_exam_origin AS m JOIN exam_origin AS e ON e.id = m.exam_origin_id
       WHERE m.question_id = ?1 ORDER BY e.exam_year DESC`,
    ).bind(id),
    // Reposts of a known exam's question, then posts whose exam is unknown.
    db.prepare(
      `SELECT s.source_url, s.source_locator, e.organization_name || ' ' || e.exam_year || ' ' || e.exam_title AS exam_title
       FROM question_exam_source AS s
       JOIN question_exam_origin AS m
         ON m.question_id = s.question_id AND m.exam_origin_id = s.exam_origin_id
       JOIN exam_origin AS e ON e.id = s.exam_origin_id
       WHERE s.question_id = ?1 AND (s.source_url <> m.source_url OR s.source_locator <> m.source_locator)
       UNION ALL
       SELECT source_url, source_locator, NULL FROM question_unattributed_source WHERE question_id = ?1`,
    ).bind(id),
    db.prepare(
      `SELECT c.id, c.title FROM concept_question AS cq JOIN concept AS c ON c.id = cq.concept_id
       WHERE cq.question_id = ?1 ORDER BY c.title`,
    ).bind(id),
  ]);
  const q = question.results[0];
  if (!q || !await mayUseClass(c, q.class_id)) return c.json({ error: 'not_found' }, 404);
  const detail: QuestionDetail = {
    id: q.id,
    classId: q.class_id,
    subjectId: q.subject_id,
    chapterId: q.chapter_id,
    className: q.class_name,
    subjectName: q.subject_name,
    chapterName: q.chapter_name,
    type: q.question_type,
    prompt: q.prompt,
    options: q.options_json ? JSON.parse(q.options_json) : null,
    answer: q.answer,
    explanation: shownExplanation(q.explanation),
    answerOrigin: q.answer_origin,
    answerSourceUrl: q.answer_source_url,
    archivedAt: q.archived_at,
    inUse: q.in_use === 1,
    topicIds: topics.results.map((t) => t.id),
    topics: topics.results,
    subjectTopicIds: subjectTopics.results.map((t) => t.id),
    subjectTopics: subjectTopics.results,
    sources: sources.results.map((s) => ({ examOriginId: s.exam_origin_id, sourceUrl: s.source_url, locator: s.source_locator })),
    sourceDetails: sources.results.map((s) => ({
      examOriginId: s.exam_origin_id,
      sourceUrl: s.source_url,
      locator: s.source_locator,
      year: s.exam_year,
      organization: s.organization_name,
      title: s.exam_title,
    })),
    otherSources: others.results.map((s) => ({ sourceUrl: s.source_url, locator: s.source_locator, examTitle: s.exam_title })),
    concepts: concepts.results,
  };
  return c.json(detail);
});

/**
 * Checks a question draft. Returns the cleaned input, or the problems that stop it from being saved
 * (codes the client translates, such as 'answer_not_option').
 */
export function checkQuestion(body: any): { input: QuestionInput; problems: [] } | { input: null; problems: QuestionProblem[] } {
  const problems: QuestionProblem[] = [];
  const type = body?.type;
  const prompt = text(body?.prompt, 5000);
  // A written answer is the whole answer, so it may be longer than an MCQ option.
  const answer = text(body?.answer, type === 'written' ? 5000 : 2000);
  // A written question may have no explanation (stored as NO_EXPLANATION); an MCQ needs one.
  const blankExplanation = typeof body?.explanation !== 'string' || !body.explanation.trim();
  const explanation = type === 'written' && blankExplanation ? NO_EXPLANATION : text(body?.explanation, 5000);
  const optionalId = (value: unknown) =>
    value === null || value === undefined ? null : isInt(value, 1, Number.MAX_SAFE_INTEGER) ? value : NaN;
  const classId = body?.classId;
  const subjectId = optionalId(body?.subjectId);
  const chapterId = optionalId(body?.chapterId);
  // Whether the subject belongs to the class is checked by the database (trg_question_placement_*).
  if (!isInt(classId, 1, Number.MAX_SAFE_INTEGER)) problems.push('class');
  if (Number.isNaN(subjectId) || Number.isNaN(chapterId) || (chapterId !== null && subjectId === null)) {
    problems.push('chapter');
  }
  if (type !== 'mcq' && type !== 'written') problems.push('type');
  if (!prompt) problems.push('prompt');
  if (!explanation) problems.push('explanation');
  if (!answer) problems.push('answer');

  let options: string[] | null = null;
  if (type === 'mcq') {
    const raw: unknown[] = Array.isArray(body.options) ? body.options : [];
    options = raw.map((o) => text(o, 1000)).filter((o): o is string => o !== null);
    if (options.length < 2 || options.length > 8 || options.length !== raw.length) problems.push('options');
    const normalized = options.map((o) => o.normalize('NFC').replace(/\s+/gu, ' ').toLowerCase());
    if (new Set(normalized).size !== options.length) problems.push('options_duplicate');
    if (answer && !options.includes(answer)) problems.push('answer_not_option');
  }

  const answerOrigin = body?.answerOrigin;
  const answerSourceUrl = body?.answerSourceUrl ? String(body.answerSourceUrl).trim() : null;
  if (answerOrigin !== 'published' && answerOrigin !== 'worked') problems.push('answer_origin');
  if (answerSourceUrl !== null && !isUrl(answerSourceUrl)) problems.push('answer_source_url');
  if (answerOrigin === 'published' && answerSourceUrl === null) problems.push('answer_source_missing');

  const topicIds = Array.isArray(body?.topicIds) && body.topicIds.every((x: unknown) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set<number>(body.topicIds)] : null;
  if (!topicIds) problems.push('topics');
  // Optional, so an import row without topics needs none. Whether each topic is in the
  // question's subject is checked by the database (trg_question_subject_topic_insert).
  const rawSubjectTopics = body?.subjectTopicIds ?? [];
  const subjectTopicIds = Array.isArray(rawSubjectTopics) && rawSubjectTopics.length <= 100
    && rawSubjectTopics.every((x: unknown) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set<number>(rawSubjectTopics)] : null;
  if (!subjectTopicIds || (subjectTopicIds.length > 0 && subjectId === null)) problems.push('subject_topics');
  const rawSources: any[] = Array.isArray(body?.sources) && body.sources.length <= 50 ? body.sources : [];
  const sources = rawSources.map((s) => ({
    examOriginId: s?.examOriginId,
    sourceUrl: typeof s?.sourceUrl === 'string' ? s.sourceUrl.trim() : '',
    locator: text(s?.locator, 200) ?? '',
  }));
  if (!Array.isArray(body?.sources) || rawSources.length !== body.sources.length
    || sources.some((s) => !isInt(s.examOriginId, 1, Number.MAX_SAFE_INTEGER) || !optionalUrl(s.sourceUrl) || !s.locator)
    || new Set(sources.map((s) => s.examOriginId)).size !== sources.length) problems.push('sources');

  if (problems.length) return { input: null, problems };
  return {
    input: {
      classId,
      subjectId: subjectId as number | null,
      chapterId: chapterId as number | null,
      type,
      prompt: prompt!, options, answer: answer!, explanation: explanation!, answerOrigin, answerSourceUrl, topicIds: topicIds!,
      subjectTopicIds: subjectTopicIds!, sources },
    problems: [],
  };
}

const parseQuestion = (body: unknown) => checkQuestion(body).input;

/** Statements that add a new question with its topics and source exams. */
export function insertQuestionStatements(db: D1Database, q: QuestionInput, hash: string) {
  return [
    db.prepare(
      `INSERT INTO question (question_hash, question_type, prompt, options_json, answer, explanation,
                             answer_origin, answer_source_url, class_id, subject_id, chapter_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    ).bind(hash, q.type, q.prompt, q.options && JSON.stringify(q.options), q.answer, q.explanation,
      q.answerOrigin, q.answerSourceUrl, q.classId, q.subjectId, q.chapterId),
    ...linkStatements(db, '(SELECT id FROM question WHERE question_hash = ?1)', q, hash),
  ];
}

/** Statements that make a question's tags, topics and source exams match the input. */
function linkStatements(db: D1Database, questionId: string, q: QuestionInput, bindId: unknown) {
  const topics = JSON.stringify(q.topicIds);
  const subjectTopics = JSON.stringify(q.subjectTopicIds);
  const sources = JSON.stringify(q.sources);
  const kept = `(SELECT json_extract(value, '$.examOriginId') FROM json_each(?2))`;
  const occurrences = `SELECT ${questionId}, json_extract(value, '$.examOriginId'), json_extract(value, '$.sourceUrl'),
                              json_extract(value, '$.locator')
                       FROM json_each(?2) WHERE true`;
  return [
    db.prepare(`DELETE FROM question_topic WHERE question_id = ${questionId}`).bind(bindId),
    db.prepare(`INSERT INTO question_topic (question_id, topic_id) SELECT ${questionId}, value FROM json_each(?2)`)
      .bind(bindId, topics),
    db.prepare(`DELETE FROM question_subject_topic WHERE question_id = ${questionId}`).bind(bindId),
    db.prepare(
      `INSERT INTO question_subject_topic (question_id, subject_topic_id) SELECT ${questionId}, value FROM json_each(?2)`,
    ).bind(bindId, subjectTopics),
    db.prepare(`DELETE FROM question_exam_source WHERE question_id = ${questionId} AND exam_origin_id NOT IN ${kept}`)
      .bind(bindId, sources),
    db.prepare(`DELETE FROM question_exam_origin WHERE question_id = ${questionId} AND exam_origin_id NOT IN ${kept}`)
      .bind(bindId, sources),
    db.prepare(
      `INSERT INTO question_exam_origin (question_id, exam_origin_id, source_url, source_locator) ${occurrences}
       ON CONFLICT (question_id, exam_origin_id)
       DO UPDATE SET source_url = excluded.source_url, source_locator = excluded.source_locator`,
    ).bind(bindId, sources),
    db.prepare(
      `INSERT INTO question_exam_source (question_id, exam_origin_id, source_url, source_locator) ${occurrences}
       ON CONFLICT DO NOTHING`,
    ).bind(bindId, sources),
  ];
}

bank.post('/questions', async (c) => {
  const q = parseQuestion(await c.req.json().catch(() => null));
  if (!q) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, q.classId)) return c.json({ error: 'class_scope' }, 403);
  const db = c.env.DB;
  const hashes = await identityHashes(q.type, q.prompt, q.options);
  const hash = hashes[0];
  const existing = await db.prepare('SELECT id FROM question WHERE question_hash IN (?1, ?2, ?3, ?4)')
    .bind(...hashes).first<{ id: number }>();
  if (existing) return c.json({ error: 'duplicate', id: existing.id }, 409);

  try {
    await db.batch(insertQuestionStatements(db, q, hash));
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
  const created = await db.prepare('SELECT id FROM question WHERE question_hash = ?1').bind(hash).first<{ id: number }>();
  return c.json({ id: created!.id }, 201);
});

// question_hash stays as imported, so the local bank still recognises an edited question.
bank.put('/questions/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const q = parseQuestion(await c.req.json().catch(() => null));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!q) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;

  const current = await db.prepare(
    `SELECT question_type, options_json, class_id, prompt, answer, explanation,
            EXISTS (SELECT 1 FROM attempt_question WHERE question_id = ?1)
            OR EXISTS (SELECT 1 FROM exam_question WHERE question_id = ?1) AS in_use
     FROM question WHERE id = ?1`,
  ).bind(id).first<{ question_type: string; options_json: string | null; class_id: number; prompt: string; answer: string; explanation: string; in_use: number }>();
  if (!current || !await mayUseClass(c, current.class_id)) return c.json({ error: 'not_found' }, 404);
  if (!await mayUseClass(c, q.classId)) return c.json({ error: 'class_scope' }, 403);
  // Attempts store the options they showed, so a used question keeps its type and options.
  const optionsJson = q.options && JSON.stringify(q.options);
  const reshaped = current.question_type !== q.type
    || (current.options_json && JSON.stringify([...JSON.parse(current.options_json)].sort()))
      !== (q.options && JSON.stringify([...q.options].sort()));
  if (current.in_use && reshaped) return c.json({ error: 'question_in_use' }, 409);

  try {
    await db.batch([
      db.prepare(
        `UPDATE question SET question_type = ?2, prompt = ?3, options_json = ?4, answer = ?5, explanation = ?6,
                             answer_origin = ?7, answer_source_url = ?8,
                             class_id = ?9, subject_id = ?10, chapter_id = ?11
         WHERE id = ?1`,
      ).bind(id, q.type, q.prompt, current.in_use ? current.options_json : optionsJson, q.answer, q.explanation,
        q.answerOrigin, q.answerSourceUrl, q.classId, q.subjectId, q.chapterId),
      ...linkStatements(db, '?1', q, id),
    ]);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
  // Pictures the edit took out go, unless another text shows them.
  await dropUnusedMedia(c.env, removedMedia(mediaKeysIn(current.prompt, current.answer, current.explanation),
    mediaKeysIn(q.prompt, q.answer, q.explanation)));
  return c.body(null, 204);
});

// Moves up to 100 questions to one class, subject and chapter, e.g. to sort imported questions into chapters.
bank.post('/questions/placement', async (c) => {
  const body = await c.req.json().catch(() => null);
  const questionIds = Array.isArray(body?.questionIds) && body.questionIds.length <= 100
    && body.questionIds.every((x: unknown) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set<number>(body.questionIds)] : null;
  const optional = (value: unknown) => value === null || isInt(value, 1, Number.MAX_SAFE_INTEGER);
  if (!questionIds?.length || !isInt(body.classId, 1, Number.MAX_SAFE_INTEGER)
    || !optional(body.subjectId) || !optional(body.chapterId)
    || (body.chapterId !== null && body.subjectId === null)) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, body.classId)) return c.json({ error: 'class_scope' }, 403);
  try {
    // Questions of classes the user may not use stay where they are.
    const { meta } = await c.env.DB.prepare(
      `UPDATE question SET class_id = ?2, subject_id = ?3, chapter_id = ?4
       WHERE id IN (SELECT value FROM json_each(?1)) AND ${inScope('class_id', '?5')}`,
    ).bind(JSON.stringify(questionIds), body.classId, body.subjectId, body.chapterId, await classScope(c)).run();
    return c.json({ moved: meta.changes });
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
});

// Replaces a question's topic tags, so tags can be added and removed without editing the rest.
bank.put('/questions/:id/topics', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  const topicIds = Array.isArray(body?.topicIds) && body.topicIds.length <= 100
    && body.topicIds.every((x: unknown) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set<number>(body.topicIds)] : null;
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!topicIds) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  if (!await db.prepare(`SELECT 1 FROM question WHERE id = ?1 AND ${inScope('class_id', '?2')}`).bind(id, await classScope(c)).first()) {
    return c.json({ error: 'not_found' }, 404);
  }
  try {
    await db.batch([
      db.prepare('DELETE FROM question_topic WHERE question_id = ?1').bind(id),
      db.prepare('INSERT INTO question_topic (question_id, topic_id) SELECT ?1, value FROM json_each(?2)')
        .bind(id, JSON.stringify(topicIds)),
    ]);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
  return c.body(null, 204);
});

// Links a question to one source exam, or changes where it appears in it, from the question's or the source's page.
bank.put('/questions/:id/sources/:sourceId', async (c) => {
  const id = routeId(c.req.param('id'));
  const sourceId = routeId(c.req.param('sourceId'));
  const body = await c.req.json().catch(() => null);
  const sourceUrl = typeof body?.sourceUrl === 'string' ? body.sourceUrl.trim() : '';
  const locator = text(body?.locator, 200);
  if (id === null || sourceId === null) return c.json({ error: 'not_found' }, 404);
  if (!optionalUrl(sourceUrl) || !locator) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const found = await db.prepare(
    `SELECT EXISTS (SELECT 1 FROM question WHERE id = ?1 AND ${inScope('class_id', '?3')}) AS question,
            EXISTS (SELECT 1 FROM exam_origin WHERE id = ?2) AS source`,
  ).bind(id, sourceId, await classScope(c)).first<{ question: number; source: number }>();
  if (!found?.question || !found.source) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare(
      `INSERT INTO question_exam_origin (question_id, exam_origin_id, source_url, source_locator) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (question_id, exam_origin_id)
       DO UPDATE SET source_url = excluded.source_url, source_locator = excluded.source_locator`,
    ).bind(id, sourceId, sourceUrl, locator),
    db.prepare(
      `INSERT INTO question_exam_source (question_id, exam_origin_id, source_url, source_locator) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT DO NOTHING`,
    ).bind(id, sourceId, sourceUrl, locator),
  ]);
  return c.body(null, 204);
});

bank.delete('/questions/:id/sources/:sourceId', async (c) => {
  const id = routeId(c.req.param('id'));
  const sourceId = routeId(c.req.param('sourceId'));
  if (id === null || sourceId === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  if (!await db.prepare(`SELECT 1 FROM question WHERE id = ?1 AND ${inScope('class_id', '?2')}`).bind(id, await classScope(c)).first()) {
    return c.json({ error: 'not_found' }, 404);
  }
  await db.batch([
    db.prepare('DELETE FROM question_exam_source WHERE question_id = ?1 AND exam_origin_id = ?2').bind(id, sourceId),
    db.prepare('DELETE FROM question_exam_origin WHERE question_id = ?1 AND exam_origin_id = ?2').bind(id, sourceId),
  ]);
  return c.body(null, 204);
});

// Replaces the concepts a question is linked to, from the question's page. Concepts outside the user's classes
// are neither added nor removed.
bank.put('/questions/:id/concepts', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  const conceptIds = Array.isArray(body?.conceptIds) && body.conceptIds.length <= 100
    && body.conceptIds.every((x: unknown) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set<number>(body.conceptIds)] : null;
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!conceptIds) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const scope = await classScope(c);
  if (!await db.prepare(`SELECT 1 FROM question WHERE id = ?1 AND ${inScope('class_id', '?2')}`).bind(id, scope).first()) {
    return c.json({ error: 'not_found' }, 404);
  }
  await db.batch([
    db.prepare(
      `DELETE FROM concept_question WHERE question_id = ?1 AND concept_id NOT IN (SELECT value FROM json_each(?2))
       AND concept_id IN (SELECT id FROM concept WHERE ${inScope('class_id', '?3')})`,
    ).bind(id, JSON.stringify(conceptIds), scope),
    db.prepare(
      `INSERT INTO concept_question (concept_id, question_id)
       SELECT c.id, ?1 FROM concept AS c WHERE c.id IN (SELECT value FROM json_each(?2)) AND ${inScope('c.class_id', '?3')}
       ON CONFLICT DO NOTHING`,
    ).bind(id, JSON.stringify(conceptIds), scope),
  ]);
  return c.body(null, 204);
});

bank.delete('/questions/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const { meta } = await c.env.DB.prepare(
    `UPDATE question SET archived_at = datetime('now') WHERE id = ?1 AND archived_at IS NULL AND ${inScope('class_id', '?2')}`,
  ).bind(id, await classScope(c)).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

bank.post('/questions/:id/restore', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const { meta } = await c.env.DB.prepare(
    `UPDATE question SET archived_at = NULL WHERE id = ?1 AND archived_at IS NOT NULL AND ${inScope('class_id', '?2')}`,
  ).bind(id, await classScope(c)).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});
