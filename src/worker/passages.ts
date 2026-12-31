import { type Context, Hono } from 'hono';
import {
  blanksIn,
  type BlankResult,
  checkBlank,
  type PassageBlank,
  MAX_PASSAGES_PER_ATTEMPT,
  passageHash,
  type PassageKind,
  passageScore,
  readAnswer,
} from '../shared/passage';
import type {
  ClassNode,
  NewPassageAttempt,
  PassageAttempt,
  PassageAttemptItem,
  PassageAttemptPage,
  PassageAttemptSummary,
  PassageCheck,
  PassageDetail,
  PassageInput,
  PassageListPage,
  PassageSaveResult,
  PassagePaper,
  PassageTopicCount,
  PassageSummary,
  SelfMark,
} from '../shared/types';
import { constraintError, isInt, routeId } from './bank';
import { dropUnusedMedia, mediaKeysIn, removedMedia } from './media';
import { type AppEnv, classScope, hasMenu, inScope, isoTime, mayUseClass, requireUser } from './session';

// English passages (migration 0020). The Passages bank menu adds and edits them (passageAdmin, under
// /api/bank/passages, so the bank's menu check runs first); everyone signed in may sit them (passages, under
// /api/passages): one to practise, a whole paper, or one from each of some topics. Answers are shown only
// once a sitting ends. Only the website has passages; the phone's change feed leaves them out.

export const passageAdmin = new Hono<AppEnv>();
export const passages = new Hono<AppEnv>();
passages.use('*', requireUser);

const PAGE_SIZE = 20;
const ATTEMPTS_PAGE_SIZE = 10;
const MAX_ATTEMPT_PASSAGES = MAX_PASSAGES_PER_ATTEMPT;
const SELF_MARKS: SelfMark[] = ['knew', 'partly', 'missed'];

const str = (value: unknown, max: number) => (typeof value === 'string' && value.length <= max ? value : null);
const trimmed = (value: unknown, max: number) => {
  const s = str(value, max)?.replace(/\r\n?/g, '\n').trim();
  return s ? s : null;
};

/** A passage from the client, checked; problems name what is wrong, in words the markup preview shows. */
async function readInput(c: Context<AppEnv>, raw: any): Promise<{ input: PassageInput | null; problems: string[] }> {
  const problems: string[] = [];
  const kind: PassageKind | null = raw?.kind === 'gap' || raw?.kind === 'written' ? raw.kind : null;
  if (!kind) problems.push('kind');
  const classId = isInt(raw?.classId, 1, Number.MAX_SAFE_INTEGER) ? raw.classId : null;
  const subjectId = isInt(raw?.subjectId, 1, Number.MAX_SAFE_INTEGER) ? raw.subjectId : null;
  const topicId = raw?.topicId == null ? null : isInt(raw.topicId, 1, Number.MAX_SAFE_INTEGER) ? raw.topicId : -1;
  const chapterId = raw?.chapterId == null ? null : isInt(raw.chapterId, 1, Number.MAX_SAFE_INTEGER) ? raw.chapterId : -1;
  if (!classId) problems.push('class');
  if (!subjectId) problems.push('subject');
  if (topicId === -1) problems.push('topic');
  if (chapterId === -1) problems.push('chapter');
  const instruction = trimmed(raw?.instruction, 2000);
  if (!instruction) problems.push('instruction');
  const body = str(raw?.body, 20000)?.replace(/\r\n?/g, '\n').trim() ?? null;
  if (body === null) problems.push('body');
  const box = raw?.box == null ? null : trimmed(raw.box, 3000);
  const marks = typeof raw?.marks === 'number' && raw.marks > 0 && raw.marks <= 100 ? raw.marks : null;
  if (marks === null) problems.push('marks');
  const number = raw?.number == null ? null : isInt(raw.number, 1, 999) ? raw.number : -1;
  if (number === -1) problems.push('number');
  const explanation = raw?.explanation == null ? null : str(raw.explanation, 10000) === null ? undefined : trimmed(raw.explanation, 10000);
  if (explanation === undefined) problems.push('explanation');

  let blanks: PassageBlank[] = [];
  let answer: string | null = null;
  if (kind === 'gap') {
    const given = Array.isArray(raw?.blanks) ? raw.blanks : [];
    const inText = blanksIn(body ?? '');
    if (!inText.length) problems.push('no_blanks');
    const byLabel = new Map<string, string>();
    const whyOf = new Map<string, string>();
    for (const b of given) {
      const label = str(b?.label, 4);
      const text = trimmed(b?.answer, 500);
      if (label && text) byLabel.set(label, text);
      const why = b?.why == null ? null : trimmed(b.why, 1000);
      if (label && why) whyOf.set(label, why);
    }
    for (const { label, count } of inText) {
      const text = byLabel.get(label);
      if (!text) {
        problems.push(`answer_missing:${label}`);
        continue;
      }
      const { sample, accepted } = readAnswer(text);
      if (!accepted.length) problems.push(`answer_missing:${label}`);
      // An answer in parts needs as many parts as the blank is written.
      else if (!sample && accepted.some((a) => a.length > 1 && a.length !== count)) problems.push(`answer_parts:${label}`);
      blanks.push({ label, answer: text, ...(whyOf.has(label) ? { why: whyOf.get(label)! } : {}) });
    }
    for (const label of byLabel.keys()) if (!inText.some((b) => b.label === label)) problems.push(`answer_extra:${label}`);
  } else if (kind === 'written') {
    answer = trimmed(raw?.answer, 20000);
    if (!answer) problems.push('answer');
  }

  if (classId && subjectId && !problems.includes('topic') && !problems.includes('chapter')) {
    const place = await c.env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM subject WHERE id = ?2 AND class_id = ?1) AS subject_ok,
              ?3 IS NULL OR EXISTS (SELECT 1 FROM subject_topic WHERE id = ?3 AND subject_id = ?2) AS topic_ok,
              ?4 IS NULL OR EXISTS (SELECT 1 FROM chapter WHERE id = ?4 AND subject_id = ?2) AS chapter_ok`,
    ).bind(classId, subjectId, topicId, chapterId).first<{ subject_ok: number; topic_ok: number; chapter_ok: number }>();
    if (!place?.subject_ok) problems.push('subject');
    else {
      if (!place.topic_ok) problems.push('topic');
      if (!place.chapter_ok) problems.push('chapter');
    }
    if (!await mayUseClass(c, classId)) problems.push('class');
  }
  if (problems.length) return { input: null, problems: [...new Set(problems)] };
  return {
    input: {
      kind: kind!, classId, subjectId, chapterId, topicId, instruction: instruction!, body: body!, box, blanks, answer,
      explanation: explanation ?? null, marks: marks!, number,
    },
    problems: [],
  };
}

const findDuplicate = async (c: Context<AppEnv>, hash: string, except: number | null) =>
  (await c.env.DB.prepare('SELECT id FROM passage WHERE passage_hash = ?1 AND id IS NOT ?2').bind(hash, except).first<{ id: number }>())?.id ?? null;

const hashOf = (p: PassageInput) => passageHash(p.kind, p.instruction, p.body);

const SUMMARY_COLUMNS = `p.id, p.kind, p.class_id, k.name AS class_name, p.subject_id, s.name AS subject_name,
  p.chapter_id, h.name AS chapter_name, p.subject_topic_id, t.name AS topic_name, p.instruction, p.marks,
  json_array_length(p.blanks_json) AS blank_count, p.number, p.archived_at`;
const SUMMARY_FROM = `FROM passage AS p JOIN class AS k ON k.id = p.class_id JOIN subject AS s ON s.id = p.subject_id
  LEFT JOIN chapter AS h ON h.id = p.chapter_id LEFT JOIN subject_topic AS t ON t.id = p.subject_topic_id`;

const summaryOf = (r: any): PassageSummary => ({
  id: r.id, kind: r.kind, classId: r.class_id, className: r.class_name, subjectId: r.subject_id, subjectName: r.subject_name,
  chapterId: r.chapter_id, chapterName: r.chapter_name, topicId: r.subject_topic_id, topicName: r.topic_name,
  instruction: r.instruction, marks: r.marks, blankCount: r.blank_count, number: r.number, archived: r.archived_at !== null,
});

/** A page of passages by the list's filters (?size= of them, up to 100); archived ones only for the bank, when asked. */
async function listPage(c: Context<AppEnv>, bank: boolean): Promise<PassageListPage> {
  const q = c.req.query();
  const num = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);
  const page = Math.max(1, num(q.page) ?? 1);
  const size = Math.min(100, Math.max(1, num(q.size) ?? PAGE_SIZE));
  const where = [
    inScope('p.class_id', '?1'),
    '(?2 IS NULL OR p.class_id = ?2)',
    '(?3 IS NULL OR p.subject_id = ?3)',
    '(?4 IS NULL OR p.subject_topic_id = ?4)',
    '(?5 IS NULL OR p.kind = ?5)',
    '(?6 IS NULL OR p.chapter_id = ?6)',
    `(?7 IS NULL OR p.instruction LIKE '%' || ?7 || '%' OR p.body LIKE '%' || ?7 || '%')`,
    bank && q.archived === '1' ? 'p.archived_at IS NOT NULL' : 'p.archived_at IS NULL',
  ].join(' AND ');
  const binds = [await classScope(c), num(q.class), num(q.subject), num(q.topic),
    q.kind === 'gap' || q.kind === 'written' ? q.kind : null, num(q.chapter), q.q?.trim() || null];
  const [rows, count] = await c.env.DB.batch<any>([
    c.env.DB.prepare(
      `SELECT ${SUMMARY_COLUMNS} ${SUMMARY_FROM} WHERE ${where}
       ORDER BY k.position, s.position, p.chapter_id IS NULL, h.position, h.name, p.number, t.position, p.id LIMIT ?8 OFFSET ?9`,
    ).bind(...binds, size, (page - 1) * size),
    c.env.DB.prepare(`SELECT count(*) AS n ${SUMMARY_FROM} WHERE ${where}`).bind(...binds),
  ]);
  return { passages: rows.results.map(summaryOf), total: count.results[0].n, page, pageSize: size };
}

// The bank

passageAdmin.get('/', async (c) => c.json(await listPage(c, true)));

passageAdmin.get('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const r = id === null ? null : await c.env.DB.prepare(
    `SELECT ${SUMMARY_COLUMNS}, p.body, p.box, p.blanks_json, p.answer, p.explanation, p.updated_at,
            (SELECT count(*) FROM passage_attempt_item WHERE passage_id = p.id) AS attempt_count
     ${SUMMARY_FROM} WHERE p.id = ?1 AND ${inScope('p.class_id', '?2')}`,
  ).bind(id, await classScope(c)).first<any>();
  if (!r) return c.json({ error: 'not_found' }, 404);
  const detail: PassageDetail = {
    id: r.id, kind: r.kind, classId: r.class_id, className: r.class_name, subjectId: r.subject_id, subjectName: r.subject_name,
    chapterId: r.chapter_id, chapterName: r.chapter_name, topicId: r.subject_topic_id, topicName: r.topic_name,
    instruction: r.instruction, body: r.body, box: r.box,
    blanks: JSON.parse(r.blanks_json), answer: r.answer, explanation: r.explanation, marks: r.marks, number: r.number,
    archived: r.archived_at !== null, attemptCount: r.attempt_count, updatedAt: isoTime(r.updated_at),
  };
  return c.json(detail);
});

const listOf = (body: any) => (Array.isArray(body?.passages) && body.passages.length >= 1 && body.passages.length <= 40 ? body.passages : null);

passageAdmin.post('/check', async (c) => {
  const rows = listOf(await c.req.json().catch(() => null));
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const checks: PassageCheck[] = [];
  for (const raw of rows) {
    const { input, problems } = await readInput(c, raw);
    checks.push({ problems, duplicateOf: input ? await findDuplicate(c, await hashOf(input), null) : null });
  }
  return c.json(checks);
});

const insertSql = `INSERT INTO passage (passage_hash, kind, class_id, subject_id, subject_topic_id, instruction, body, box,
  blanks_json, answer, marks, chapter_id, number, explanation, created_by_user_id)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15) RETURNING id`;
const bindInput = (p: PassageInput, hash: string) =>
  [hash, p.kind, p.classId, p.subjectId, p.topicId, p.instruction, p.body, p.box, JSON.stringify(p.blanks), p.answer, p.marks, p.chapterId, p.number,
    p.explanation];

// Saves the passages that have no problems and repeat none already in the bank (or earlier in the list).
passageAdmin.post('/save', async (c) => {
  const rows = listOf(await c.req.json().catch(() => null));
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const result: PassageSaveResult = { saved: [], skipped: [] };
  const seen = new Set<string>();
  for (const [index, raw] of rows.entries()) {
    const { input } = await readInput(c, raw);
    if (!input) {
      result.skipped.push({ index, reason: 'problems' });
      continue;
    }
    const hash = await hashOf(input);
    const duplicateOf = await findDuplicate(c, hash, null);
    if (duplicateOf !== null || seen.has(hash)) {
      result.skipped.push({ index, reason: 'duplicate', ...(duplicateOf !== null ? { duplicateOf } : {}) });
      continue;
    }
    seen.add(hash);
    try {
      const row = await c.env.DB.prepare(insertSql).bind(...bindInput(input, hash), c.get('userId')).first<{ id: number }>();
      result.saved.push({ index, id: row!.id });
    } catch (error) {
      constraintError(error);
      result.skipped.push({ index, reason: 'problems' });
    }
  }
  return c.json(result);
});

passageAdmin.put('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const old = await c.env.DB.prepare('SELECT class_id, instruction, body, answer, explanation FROM passage WHERE id = ?1').bind(id)
    .first<{ class_id: number; instruction: string; body: string; answer: string | null; explanation: string | null }>();
  if (!old || !await mayUseClass(c, old.class_id)) return c.json({ error: 'not_found' }, 404);
  const { input, problems } = await readInput(c, await c.req.json().catch(() => null));
  if (!input) return c.json({ error: 'invalid', problems }, 400);
  const hash = await hashOf(input);
  const duplicateOf = await findDuplicate(c, hash, id);
  if (duplicateOf !== null) return c.json({ error: 'duplicate', duplicateOf }, 409);
  try {
    await c.env.DB.prepare(
      `UPDATE passage SET passage_hash = ?1, kind = ?2, class_id = ?3, subject_id = ?4, subject_topic_id = ?5, instruction = ?6,
         body = ?7, box = ?8, blanks_json = ?9, answer = ?10, marks = ?11, chapter_id = ?12, number = ?13, explanation = ?14,
         updated_at = datetime('now')
       WHERE id = ?15`,
    ).bind(...bindInput(input, hash), id).run();
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
  await dropUnusedMedia(c.env, removedMedia(mediaKeysIn(old.instruction, old.body, old.answer, old.explanation),
    mediaKeysIn(input.instruction, input.body, input.answer, input.explanation)));
  return c.body(null, 204);
});

// A passage someone has sat is archived, so their results keep it; one nobody has sat is deleted.
passageAdmin.delete('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const row = id === null ? null : await c.env.DB.prepare(
    `SELECT class_id, instruction, body, answer, explanation, EXISTS (SELECT 1 FROM passage_attempt_item WHERE passage_id = ?1) AS used
     FROM passage WHERE id = ?1`,
  ).bind(id).first<{ class_id: number; instruction: string; body: string; answer: string | null; explanation: string | null; used: number }>();
  if (!row || !await mayUseClass(c, row.class_id)) return c.json({ error: 'not_found' }, 404);
  await c.env.DB.prepare(row.used ? `UPDATE passage SET archived_at = datetime('now') WHERE id = ?1` : 'DELETE FROM passage WHERE id = ?1')
    .bind(id).run();
  if (!row.used) await dropUnusedMedia(c.env, mediaKeysIn(row.instruction, row.body, row.answer, row.explanation));
  return c.json({ archived: !!row.used });
});

passageAdmin.post('/:id/restore', async (c) => {
  const id = routeId(c.req.param('id'));
  const row = id === null ? null : await c.env.DB.prepare('SELECT class_id FROM passage WHERE id = ?1').bind(id).first<{ class_id: number }>();
  if (!row || !await mayUseClass(c, row.class_id)) return c.json({ error: 'not_found' }, 404);
  await c.env.DB.prepare('UPDATE passage SET archived_at = NULL WHERE id = ?1').bind(id).run();
  return c.body(null, 204);
});

// Sitting them

passages.get('/', async (c) => c.json(await listPage(c, false)));

// The papers: chapters with passages, each sat whole.
passages.get('/papers', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.subject_id, p.chapter_id, h.name, count(*) AS n, sum(p.marks) AS marks
     FROM passage AS p JOIN chapter AS h ON h.id = p.chapter_id
     WHERE p.archived_at IS NULL AND ${inScope('p.class_id', '?1')}
     GROUP BY p.chapter_id ORDER BY h.position, h.name`,
  ).bind(await classScope(c)).all<any>();
  return c.json(results.map((r): PassagePaper => ({ subjectId: r.subject_id, chapterId: r.chapter_id, chapterName: r.name, count: r.n, marks: r.marks })));
});

/**
 * The class tree for the English pages, from the site: the phone and desktop apps keep the bank's tree on the device,
 * and it may not have a subject made since their last sync, while passages are only on the site. Only subjects with
 * passages, unless ?all=1 for the Passages menu, which adds passages to any subject. Counts are passages.
 */
passages.get('/classes', async (c) => {
  const all = c.req.query('all') === '1' && hasMenu(c, 'passages');
  const db = c.env.DB;
  const scope = await classScope(c);
  const used = all ? '1' : 'EXISTS (SELECT 1 FROM passage AS p WHERE p.subject_id = s.id AND p.archived_at IS NULL)';
  const [subjects, chapters, topics, classes] = await db.batch<any>([
    db.prepare(
      `SELECT s.id, s.class_id, s.name, (SELECT count(*) FROM passage AS p WHERE p.subject_id = s.id AND p.archived_at IS NULL) AS n
       FROM subject AS s WHERE ${used} AND ${inScope('s.class_id', '?1')} ORDER BY s.position, s.name`,
    ).bind(scope),
    db.prepare(
      `SELECT h.id, h.subject_id, h.name, (SELECT count(*) FROM passage AS p WHERE p.chapter_id = h.id AND p.archived_at IS NULL) AS n
       FROM chapter AS h ORDER BY h.position, h.name`,
    ),
    db.prepare(
      `SELECT t.id, t.subject_id, t.name, (SELECT count(*) FROM passage AS p WHERE p.subject_topic_id = t.id AND p.archived_at IS NULL) AS n
       FROM subject_topic AS t ORDER BY t.position, t.name`,
    ),
    db.prepare(`SELECT k.id, k.name FROM class AS k WHERE ${inScope('k.id', '?1')} ORDER BY k.position, k.name`).bind(scope),
  ]);
  const node = (r: any) => ({ id: r.id, name: r.name, questionCount: r.n, mcqCount: 0 });
  const tree: ClassNode[] = classes.results.map((k) => {
    const own = subjects.results.filter((s) => s.class_id === k.id).map((s) => ({
      ...node(s),
      chapters: chapters.results.filter((h) => h.subject_id === s.id).map(node),
      topics: topics.results.filter((t) => t.subject_id === s.id).map(node),
    }));
    return { id: k.id, name: k.name, questionCount: own.reduce((n, s) => n + s.questionCount, 0), mcqCount: 0, subjects: own };
  }).filter((k) => all || k.subjects.length > 0);
  return c.json(tree);
});

// How many passages each subject topic has, so an exam by topic can offer up to that many from each.
passages.get('/topics', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.subject_id, p.subject_topic_id, count(*) AS n FROM passage AS p
     WHERE p.archived_at IS NULL AND p.subject_topic_id IS NOT NULL AND ${inScope('p.class_id', '?1')}
     GROUP BY p.subject_id, p.subject_topic_id`,
  ).bind(await classScope(c)).all<any>();
  return c.json(results.map((r): PassageTopicCount => ({ subjectId: r.subject_id, topicId: r.subject_topic_id, count: r.n })));
});

// One's sittings, newest first, ?page= at a time.
passages.get('/attempts', async (c) => {
  const page = Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1);
  const db = c.env.DB;
  const [rows, count] = await db.batch<any>([
    db.prepare(
      `SELECT a.id, a.title, a.status, a.started_at, a.ended_at, a.total, a.score,
              (SELECT count(*) FROM passage_attempt_item WHERE attempt_id = a.id) AS n
       FROM passage_attempt AS a WHERE a.user_id = ?1 ORDER BY a.started_at DESC, a.id DESC LIMIT ?2 OFFSET ?3`,
    ).bind(c.get('userId'), ATTEMPTS_PAGE_SIZE, (page - 1) * ATTEMPTS_PAGE_SIZE),
    db.prepare('SELECT count(*) AS n FROM passage_attempt WHERE user_id = ?1').bind(c.get('userId')),
  ]);
  const body: PassageAttemptPage = {
    attempts: rows.results.map((r): PassageAttemptSummary => ({
      id: r.id, title: r.title, status: r.status, startedAt: isoTime(r.started_at), endedAt: r.ended_at && isoTime(r.ended_at),
      total: r.total, score: r.score, passageCount: r.n,
    })),
    total: count.results[0].n, page, pageSize: ATTEMPTS_PAGE_SIZE,
  };
  return c.json(body);
});

passages.post('/attempts', async (c) => {
  const body = (await c.req.json().catch(() => null)) as NewPassageAttempt | null;
  const minutes = body?.minutes ?? null;
  if (!body || (minutes !== null && !isInt(minutes, 1, 600))) return c.json({ error: 'invalid' }, 400);
  const scope = await classScope(c);
  const db = c.env.DB;
  let rows: { id: number; marks: number; topic: string | null; instruction: string }[] = [];
  let title = '';
  const columns = `SELECT p.id, p.marks, t.name AS topic, p.instruction FROM passage AS p LEFT JOIN subject_topic AS t ON t.id = p.subject_topic_id`;
  const open = `p.archived_at IS NULL AND ${inScope('p.class_id', '?1')}`;
  if ('passageIds' in body) {
    const ids = Array.isArray(body.passageIds) && body.passageIds.length >= 1 && body.passageIds.length <= MAX_ATTEMPT_PASSAGES
      && body.passageIds.every((x) => isInt(x, 1, Number.MAX_SAFE_INTEGER)) ? [...new Set(body.passageIds)] : null;
    if (!ids) return c.json({ error: 'invalid' }, 400);
    const { results } = await db.prepare(`${columns} JOIN json_each(?2) AS j ON j.value = p.id WHERE ${open} ORDER BY j.key`)
      .bind(scope, JSON.stringify(ids)).all<any>();
    rows = results;
    title = rows.length === 1 ? (rows[0].topic ?? rows[0].instruction.slice(0, 80)) : '';
  } else if ('chapterId' in body) {
    if (!isInt(body.chapterId, 1, Number.MAX_SAFE_INTEGER)) return c.json({ error: 'invalid' }, 400);
    const { results } = await db.prepare(`${columns} WHERE ${open} AND p.chapter_id = ?2 ORDER BY p.number, p.id LIMIT ?3`)
      .bind(scope, body.chapterId, MAX_ATTEMPT_PASSAGES).all<any>();
    rows = results;
    title = (await db.prepare('SELECT name FROM chapter WHERE id = ?1').bind(body.chapterId).first<{ name: string }>())?.name ?? '';
  } else if ('topics' in body) {
    const topics = Array.isArray(body.topics) && body.topics.length >= 1 && body.topics.length <= MAX_ATTEMPT_PASSAGES
      && body.topics.every((x) => isInt(x?.topicId, 1, Number.MAX_SAFE_INTEGER) && isInt(x?.count, 1, MAX_ATTEMPT_PASSAGES))
      ? body.topics.map((x) => ({ topicId: x.topicId, count: x.count })) : null;
    if (!topics || new Set(topics.map((x) => x.topicId)).size !== topics.length
      || topics.reduce((sum, x) => sum + x.count, 0) > MAX_ATTEMPT_PASSAGES
      || !isInt(body.subjectId, 1, Number.MAX_SAFE_INTEGER)) return c.json({ error: 'invalid' }, 400);
    // Each topic's own number of passages, picked at random, in the topics' order on the subject.
    // A topic with fewer passages than asked gives all it has.
    const { results } = await db.prepare(
      `SELECT id, marks, topic, instruction FROM (
         SELECT p.id, p.marks, t.name AS topic, p.instruction, t.position AS place, json_extract(j.value, '$.count') AS wanted,
                row_number() OVER (PARTITION BY p.subject_topic_id ORDER BY random()) AS pick
         FROM passage AS p JOIN subject_topic AS t ON t.id = p.subject_topic_id
         JOIN json_each(?3) AS j ON json_extract(j.value, '$.topicId') = p.subject_topic_id
         WHERE ${open} AND p.subject_id = ?2)
       WHERE pick <= wanted ORDER BY place, topic, pick LIMIT ?4`,
    ).bind(scope, body.subjectId, JSON.stringify(topics), MAX_ATTEMPT_PASSAGES).all<any>();
    rows = results;
  } else {
    return c.json({ error: 'invalid' }, 400);
  }
  if (!rows.length) return c.json({ error: 'no_passages' }, 400);
  if (!title) title = [...new Set(rows.map((r) => r.topic).filter(Boolean))].join(', ').slice(0, 120) || 'English';
  const total = rows.reduce((sum, r) => sum + r.marks, 0);
  const attempt = await db.prepare(
    `INSERT INTO passage_attempt (user_id, title, total, deadline_at)
     VALUES (?1, ?2, ?3, CASE WHEN ?4 IS NULL THEN NULL ELSE datetime('now', '+' || ?4 || ' minutes') END) RETURNING id`,
  ).bind(c.get('userId'), title, total, minutes).first<{ id: number }>();
  await db.batch(rows.map((r, i) => db.prepare('INSERT INTO passage_attempt_item (attempt_id, position, passage_id) VALUES (?1, ?2, ?3)')
    .bind(attempt!.id, i + 1, r.id)));
  return c.json({ id: attempt!.id }, 201);
});

type ItemRow = {
  position: number; passage_id: number; responses_json: string; judged_json: string; self_mark: SelfMark | null; score: number;
  kind: PassageKind; topic: string | null; instruction: string; body: string; box: string | null; blanks_json: string;
  answer: string | null; explanation: string | null; marks: number;
};

/** The attempt if it is this user's (or any, for admins), ending it first when its time ran out. */
async function loadAttempt(c: Context<AppEnv>, id: number | null) {
  if (id === null) return null;
  const db = c.env.DB;
  const attempt = await db.prepare(
    `SELECT *, datetime('now') AS now FROM passage_attempt WHERE id = ?1 AND (user_id = ?2 OR ?3)`,
  ).bind(id, c.get('userId'), c.get('isAdmin') ? 1 : 0).first<any>();
  if (!attempt) return null;
  const { results: items } = await db.prepare(
    `SELECT i.position, i.passage_id, i.responses_json, i.judged_json, i.self_mark, i.score,
            p.kind, t.name AS topic, p.instruction, p.body, p.box, p.blanks_json, p.answer, p.explanation, p.marks
     FROM passage_attempt_item AS i JOIN passage AS p ON p.id = i.passage_id
     LEFT JOIN subject_topic AS t ON t.id = p.subject_topic_id
     WHERE i.attempt_id = ?1 ORDER BY i.position`,
  ).bind(id).all<ItemRow>();
  if (attempt.status === 'in_progress' && attempt.deadline_at && attempt.now > attempt.deadline_at) {
    await finish(c, attempt, items, 'expired', null);
    return loadAttempt(c, id);
  }
  return { attempt, items };
}

/** Each item's score from its judged blanks or self mark, and the attempt's total. */
const scoreItem = (item: ItemRow, judged: Record<string, string>, selfMark: SelfMark | null) =>
  passageScore(item.kind, item.marks, judged, JSON.parse(item.blanks_json).length, selfMark);

/** Ends a sitting: checks every typed blank, and saves the results and the score. */
async function finish(c: Context<AppEnv>, attempt: any, items: ItemRow[], status: 'submitted' | 'expired',
  latest: Map<number, Record<string, string[]>> | null) {
  const db = c.env.DB;
  let total = 0;
  const updates = items.map((item) => {
    const responses = latest?.get(item.position) ?? JSON.parse(item.responses_json);
    const judged: Record<string, BlankResult> = {};
    for (const b of JSON.parse(item.blanks_json) as PassageBlank[]) judged[b.label] = checkBlank(b.answer, responses[b.label]);
    const score = scoreItem(item, judged, item.self_mark);
    total += score;
    return db.prepare('UPDATE passage_attempt_item SET responses_json = ?3, judged_json = ?4, score = ?5 WHERE attempt_id = ?1 AND position = ?2')
      .bind(attempt.id, item.position, JSON.stringify(responses), JSON.stringify(judged), score);
  });
  await db.batch([
    ...updates,
    db.prepare(
      `UPDATE passage_attempt SET status = ?2, score = ?3,
         ended_at = CASE WHEN ?2 = 'expired' THEN deadline_at ELSE datetime('now') END
       WHERE id = ?1 AND status = 'in_progress'`,
    ).bind(attempt.id, status, Math.round(total * 100) / 100),
  ]);
}

function attemptView(attempt: any, items: ItemRow[]): PassageAttempt {
  const ended = attempt.status !== 'in_progress';
  let toJudge = 0;
  const view = items.map((item): PassageAttemptItem => {
    const judged = JSON.parse(item.judged_json) as Record<string, BlankResult>;
    if (ended) toJudge += item.kind === 'written' ? (item.self_mark ? 0 : 1) : Object.values(judged).filter((v) => v === 'self').length;
    return {
      position: item.position, passageId: item.passage_id, kind: item.kind, topicName: item.topic, instruction: item.instruction,
      body: item.body, box: item.box, marks: item.marks, responses: JSON.parse(item.responses_json),
      blanks: ended ? JSON.parse(item.blanks_json) : null, judged: ended ? judged : null, answer: ended ? item.answer : null,
      explanation: ended ? item.explanation : null,
      selfMark: item.self_mark, score: item.score,
    };
  });
  return {
    id: attempt.id, title: attempt.title, status: attempt.status, startedAt: isoTime(attempt.started_at),
    deadlineAt: attempt.deadline_at && isoTime(attempt.deadline_at), endedAt: attempt.ended_at && isoTime(attempt.ended_at),
    serverNow: isoTime(attempt.now), total: attempt.total, score: attempt.score, toJudge, items: view,
  };
}

passages.get('/attempts/:id', async (c) => {
  const found = await loadAttempt(c, routeId(c.req.param('id')));
  return found ? c.json(attemptView(found.attempt, found.items)) : c.json({ error: 'not_found' }, 404);
});

/** [{ position, responses: { a: ["an"] } }] from the client, or null when malformed. */
function readResponses(value: unknown): Map<number, Record<string, string[]>> | null {
  if (!Array.isArray(value) || value.length > MAX_ATTEMPT_PASSAGES) return null;
  const out = new Map<number, Record<string, string[]>>();
  for (const item of value) {
    if (!isInt(item?.position, 1, MAX_ATTEMPT_PASSAGES) || typeof item.responses !== 'object' || item.responses === null) return null;
    const responses: Record<string, string[]> = {};
    for (const [label, parts] of Object.entries(item.responses)) {
      if (!/^[a-z0-9]{1,4}$/.test(label) || !Array.isArray(parts) || parts.length > 6) return null;
      responses[label] = parts.map((p) => (typeof p === 'string' ? p.slice(0, 300) : ''));
    }
    out.set(item.position, responses);
  }
  return out;
}

// Saves what was typed so far, while the sitting is open.
passages.put('/attempts/:id/responses', async (c) => {
  const found = await loadAttempt(c, routeId(c.req.param('id')));
  if (!found || found.attempt.user_id !== c.get('userId')) return c.json({ error: 'not_found' }, 404);
  if (found.attempt.status !== 'in_progress') return c.json({ error: 'ended' }, 409);
  const latest = readResponses((await c.req.json().catch(() => null))?.items);
  if (!latest) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const updates = [...latest].map(([position, responses]) =>
    db.prepare('UPDATE passage_attempt_item SET responses_json = ?3 WHERE attempt_id = ?1 AND position = ?2')
      .bind(found.attempt.id, position, JSON.stringify(responses)));
  if (updates.length) await db.batch(updates);
  return c.body(null, 204);
});

passages.post('/attempts/:id/submit', async (c) => {
  const found = await loadAttempt(c, routeId(c.req.param('id')));
  if (!found || found.attempt.user_id !== c.get('userId')) return c.json({ error: 'not_found' }, 404);
  if (found.attempt.status === 'in_progress') {
    const latest = readResponses((await c.req.json().catch(() => null))?.items ?? []);
    if (!latest) return c.json({ error: 'invalid' }, 400);
    await finish(c, found.attempt, found.items, 'submitted', latest);
  }
  const done = await loadAttempt(c, found.attempt.id);
  return c.json(attemptView(done!.attempt, done!.items));
});

// After the sitting: the student judges a sample answer, or marks a written passage, against the answer.
passages.put('/attempts/:id/items/:position/judge', async (c) => {
  const found = await loadAttempt(c, routeId(c.req.param('id')));
  if (!found || found.attempt.user_id !== c.get('userId')) return c.json({ error: 'not_found' }, 404);
  if (found.attempt.status === 'in_progress') return c.json({ error: 'not_ended' }, 409);
  const item = found.items.find((i) => i.position === Number(c.req.param('position')));
  if (!item) return c.json({ error: 'not_found' }, 404);
  const body = await c.req.json().catch(() => null);
  const judged = JSON.parse(item.judged_json) as Record<string, BlankResult>;
  let selfMark = item.self_mark;
  if (item.kind === 'written') {
    if (!SELF_MARKS.includes(body?.selfMark)) return c.json({ error: 'invalid' }, 400);
    selfMark = body.selfMark;
  } else {
    // Only blanks with a sample answer are the student's to judge.
    const samples = new Set((JSON.parse(item.blanks_json) as PassageBlank[]).filter((b) => readAnswer(b.answer).sample).map((b) => b.label));
    const label = body?.label;
    if (!samples.has(label) || !['right', 'wrong', 'self'].includes(body?.result)) return c.json({ error: 'invalid' }, 400);
    judged[label] = body.result;
  }
  const score = scoreItem(item, judged, selfMark);
  const db = c.env.DB;
  await db.batch([
    db.prepare('UPDATE passage_attempt_item SET judged_json = ?3, self_mark = ?4, score = ?5 WHERE attempt_id = ?1 AND position = ?2')
      .bind(found.attempt.id, item.position, JSON.stringify(judged), selfMark, score),
    db.prepare('UPDATE passage_attempt SET score = round((SELECT sum(score) FROM passage_attempt_item WHERE attempt_id = ?1), 2) WHERE id = ?1')
      .bind(found.attempt.id),
  ]);
  const done = await loadAttempt(c, found.attempt.id);
  return c.json(attemptView(done!.attempt, done!.items));
});

passages.delete('/attempts/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  const { meta } = await c.env.DB.prepare('DELETE FROM passage_attempt WHERE id = ?1 AND user_id = ?2').bind(id, c.get('userId')).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});
