import { Hono, type Context } from 'hono';
import type { ClassNode } from '../shared/types';
import { constraintError, isInt, routeId, text } from './bank';
import { type AppEnv, classScope, inScope, mayUseClass } from './session';

// Classes, their subjects and the subjects' chapters and topics. Mounted under the bank router, which lets
// any signed-in user read the tree (GET /classes) and checks the menu for everything else.
export const hierarchy = new Hono<AppEnv>();

// A user limited to some classes changes only what is inside them, and adds no classes.
hierarchy.use('*', async (c, next) => {
  const [, section, rawId] = c.req.path.replace(/^\/api\/bank/, '').split('/');
  // Mounted at the bank's root, so this sees other bank paths too.
  if (!['classes', 'subjects', 'chapters', 'subject-topics'].includes(section)) return next();
  if (c.req.method === 'GET' || (await classScope(c)) === null) return next();
  const db = c.env.DB;
  const classOf = async (sql: string, id: unknown) =>
    isInt(id, 1, Number.MAX_SAFE_INTEGER) ? (await db.prepare(sql).bind(id).first<{ class_id: number }>())?.class_id : undefined;
  const subjectClass = 'SELECT class_id FROM subject WHERE id = ?1';
  let classId: number | undefined;
  if (rawId === undefined) {
    const body = await c.req.json().catch(() => null);
    if (section === 'subjects') classId = isInt(body?.classId, 1, Number.MAX_SAFE_INTEGER) ? body.classId : undefined;
    else if (section === 'chapters' || section === 'subject-topics') classId = await classOf(subjectClass, body?.subjectId);
  } else {
    const id = routeId(rawId);
    if (section === 'classes') classId = id ?? undefined;
    else if (section === 'subjects') classId = await classOf(subjectClass, id);
    else if (section === 'chapters') {
      classId = await classOf('SELECT s.class_id FROM chapter AS h JOIN subject AS s ON s.id = h.subject_id WHERE h.id = ?1', id);
    } else if (section === 'subject-topics') {
      classId = await classOf('SELECT s.class_id FROM subject_topic AS t JOIN subject AS s ON s.id = t.subject_id WHERE t.id = ?1', id);
    }
  }
  return (await mayUseClass(c, classId)) ? next() : c.json({ error: 'class_scope' }, 403);
});

const COUNTS = `count(q.id) AS question_count, count(q.id) FILTER (WHERE q.question_type = 'mcq') AS mcq_count`;

// Users who were given only some classes see only those.
hierarchy.get('/classes', async (c) => {
  const db = c.env.DB;
  const [classes, subjects, chapters, topics] = await db.batch<any>([
    db.prepare(
      `SELECT k.id, k.name, ${COUNTS} FROM class AS k
       LEFT JOIN question AS q ON q.class_id = k.id AND q.archived_at IS NULL
       WHERE ${inScope('k.id', '?1')}
       GROUP BY k.id ORDER BY k.position, k.name`,
    ).bind(await classScope(c)),
    db.prepare(
      `SELECT s.id, s.class_id, s.name, ${COUNTS} FROM subject AS s
       LEFT JOIN question AS q ON q.subject_id = s.id AND q.archived_at IS NULL
       GROUP BY s.id ORDER BY s.position, s.name`,
    ),
    db.prepare(
      `SELECT h.id, h.subject_id, h.name, ${COUNTS} FROM chapter AS h
       LEFT JOIN question AS q ON q.chapter_id = h.id AND q.archived_at IS NULL
       GROUP BY h.id ORDER BY h.position, h.name`,
    ),
    db.prepare(
      `SELECT t.id, t.subject_id, t.name, ${COUNTS} FROM subject_topic AS t
       LEFT JOIN question_subject_topic AS qt ON qt.subject_topic_id = t.id
       LEFT JOIN question AS q ON q.id = qt.question_id AND q.archived_at IS NULL
       GROUP BY t.id ORDER BY t.position, t.name`,
    ),
  ]);
  const counts = (r: any) => ({ questionCount: r.question_count, mcqCount: r.mcq_count });
  const tree: ClassNode[] = classes.results.map((k) => ({
    id: k.id,
    name: k.name,
    ...counts(k),
    subjects: subjects.results.filter((s) => s.class_id === k.id).map((s) => ({
      id: s.id,
      name: s.name,
      ...counts(s),
      chapters: chapters.results.filter((h) => h.subject_id === s.id).map((h) => ({ id: h.id, name: h.name, ...counts(h) })),
      topics: topics.results.filter((t) => t.subject_id === s.id).map((t) => ({ id: t.id, name: t.name, ...counts(t) })),
    })),
  }));
  return c.json(tree);
});

/**
 * Adds a row named body.name, placed after its siblings. parentKey names the body field
 * holding the parent's id; the SQL binds the name as ?1 and that id as ?2.
 */
async function create(c: Context<AppEnv>, sql: string, parentKey?: 'classId' | 'subjectId') {
  const body = await c.req.json().catch(() => null);
  const name = text(body?.name, 120);
  const parentId = parentKey ? body?.[parentKey] : null;
  if (!name || (parentKey && !isInt(parentId, 1, Number.MAX_SAFE_INTEGER))) return c.json({ error: 'invalid' }, 400);
  try {
    const statement = c.env.DB.prepare(sql);
    const row = await (parentKey ? statement.bind(name, parentId) : statement.bind(name)).first<{ id: number }>();
    return row ? c.json({ id: row.id }, 201) : c.json({ error: 'not_found' }, 404);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
}

async function rename(c: Context<AppEnv>, table: 'class' | 'subject' | 'chapter' | 'subject_topic') {
  const id = routeId(c.req.param('id') ?? '');
  const body = await c.req.json().catch(() => null);
  const name = text(body?.name, 120);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!name) return c.json({ error: 'invalid' }, 400);
  try {
    const { meta } = await c.env.DB.prepare(`UPDATE ${table} SET name = ?2 WHERE id = ?1`).bind(id, name).run();
    return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
  } catch (error) {
    const failure = constraintError(error);
    return c.json({ error: failure.error }, failure.status);
  }
}

hierarchy.post('/classes', (c) => create(c,
  `INSERT INTO class (name, position) VALUES (?1, coalesce((SELECT max(position) FROM class), 0) + 1) RETURNING id`));

hierarchy.post('/subjects', (c) => create(c,
  `INSERT INTO subject (class_id, name, position)
   SELECT id, ?1, coalesce((SELECT max(position) FROM subject WHERE class_id = ?2), 0) + 1 FROM class WHERE id = ?2
   RETURNING id`, 'classId'));

hierarchy.post('/chapters', (c) => create(c,
  `INSERT INTO chapter (subject_id, name, position)
   SELECT id, ?1, coalesce((SELECT max(position) FROM chapter WHERE subject_id = ?2), 0) + 1 FROM subject WHERE id = ?2
   RETURNING id`, 'subjectId'));

hierarchy.post('/subject-topics', (c) => create(c,
  `INSERT INTO subject_topic (subject_id, name, position)
   SELECT id, ?1, coalesce((SELECT max(position) FROM subject_topic WHERE subject_id = ?2), 0) + 1 FROM subject WHERE id = ?2
   RETURNING id`, 'subjectId'));

hierarchy.put('/classes/:id', (c) => rename(c, 'class'));
hierarchy.put('/subjects/:id', (c) => rename(c, 'subject'));
hierarchy.put('/chapters/:id', (c) => rename(c, 'chapter'));
hierarchy.put('/subject-topics/:id', (c) => rename(c, 'subject_topic'));

// Deleting needs an empty node: move its questions (and remove its children) first.
// Exam filters on a deleted exam are dropped; a live exam that uses the node blocks the delete.

hierarchy.delete('/classes/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const usage = await c.env.DB.prepare(
    `SELECT (SELECT count(*) FROM class WHERE id = ?1) AS found,
            (SELECT count(*) FROM subject WHERE class_id = ?1) AS subjects,
            (SELECT count(*) FROM question WHERE class_id = ?1) AS questions,
            (SELECT count(*) FROM concept WHERE class_id = ?1) AS concepts,
            (SELECT count(*) FROM exam WHERE class_id = ?1) AS exams,
            (SELECT count(*) FROM passage WHERE class_id = ?1) AS passages,
            (SELECT count(*) FROM question_import WHERE default_class_id = ?1) AS imports`,
  ).bind(id).first<any>();
  if (!usage.found) return c.json({ error: 'not_found' }, 404);
  if (usage.subjects) return c.json({ error: 'has_children', count: usage.subjects }, 409);
  if (usage.questions) return c.json({ error: 'has_questions', count: usage.questions }, 409);
  if (usage.concepts) return c.json({ error: 'has_concepts', count: usage.concepts }, 409);
  if (usage.exams) return c.json({ error: 'in_use', count: usage.exams }, 409);
  if (usage.passages) return c.json({ error: 'has_questions', count: usage.passages }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE question_import SET default_class_id = NULL WHERE default_class_id = ?1').bind(id),
    c.env.DB.prepare('DELETE FROM class WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

hierarchy.delete('/subjects/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const usage = await db.prepare(
    `SELECT (SELECT count(*) FROM subject WHERE id = ?1) AS found,
            (SELECT count(*) FROM chapter WHERE subject_id = ?1)
            + (SELECT count(*) FROM subject_topic WHERE subject_id = ?1) AS chapters,
            (SELECT count(*) FROM question WHERE subject_id = ?1) AS questions,
            (SELECT count(*) FROM concept WHERE subject_id = ?1) AS concepts,
            (SELECT count(*) FROM passage WHERE subject_id = ?1) AS passages,
            (SELECT count(*) FROM exam_subject_filter AS f JOIN exam AS e ON e.id = f.exam_id
             WHERE f.subject_id = ?1 AND e.archived_at IS NULL) AS exams`,
  ).bind(id).first<any>();
  if (!usage.found) return c.json({ error: 'not_found' }, 404);
  if (usage.chapters) return c.json({ error: 'has_children', count: usage.chapters }, 409);
  if (usage.questions) return c.json({ error: 'has_questions', count: usage.questions }, 409);
  if (usage.concepts) return c.json({ error: 'has_concepts', count: usage.concepts }, 409);
  if (usage.exams) return c.json({ error: 'in_use', count: usage.exams }, 409);
  if (usage.passages) return c.json({ error: 'has_questions', count: usage.passages }, 409);
  await db.batch([
    db.prepare('DELETE FROM exam_subject_filter WHERE subject_id = ?1').bind(id),
    db.prepare('DELETE FROM subject WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

hierarchy.delete('/chapters/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const usage = await db.prepare(
    `SELECT (SELECT count(*) FROM chapter WHERE id = ?1) AS found,
            (SELECT count(*) FROM question WHERE chapter_id = ?1) AS questions,
            (SELECT count(*) FROM concept WHERE chapter_id = ?1) AS concepts,
            (SELECT count(*) FROM passage WHERE chapter_id = ?1) AS passages,
            (SELECT count(*) FROM exam_chapter_filter AS f JOIN exam AS e ON e.id = f.exam_id
             WHERE f.chapter_id = ?1 AND e.archived_at IS NULL) AS exams`,
  ).bind(id).first<any>();
  if (!usage.found) return c.json({ error: 'not_found' }, 404);
  if (usage.questions) return c.json({ error: 'has_questions', count: usage.questions }, 409);
  if (usage.concepts) return c.json({ error: 'has_concepts', count: usage.concepts }, 409);
  if (usage.exams) return c.json({ error: 'in_use', count: usage.exams }, 409);
  if (usage.passages) return c.json({ error: 'has_questions', count: usage.passages }, 409);
  await db.batch([
    db.prepare('DELETE FROM exam_chapter_filter WHERE chapter_id = ?1').bind(id),
    db.prepare('DELETE FROM chapter WHERE id = ?1').bind(id),
  ]);
  return c.body(null, 204);
});

// A topic is optional on its questions, so deleting one only takes it off them; the questions stay.
hierarchy.delete('/subject-topics/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [, deleted] = await db.batch([
    db.prepare('DELETE FROM question_subject_topic WHERE subject_topic_id = ?1').bind(id),
    db.prepare('DELETE FROM subject_topic WHERE id = ?1').bind(id),
  ]);
  return deleted.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});
