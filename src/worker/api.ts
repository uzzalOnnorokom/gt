import { Hono } from 'hono';
import type {
  AnswerChange,
  Attempt,
  AttemptResult,
  AttemptStatus,
  Catalog,
  ExamSummary,
  HistoryPage,
  NewExam,
  QuestionSetMode,
  QuestionType,
  Report,
  ReportQuestionPage,
  ReportRow,
  RevealedAnswer,
  SelfMark,
  TopicPerformance,
  User,
} from '../shared/types';
import { shownExplanation } from '../shared/types';
import { type AppEnv, classScope, inScope, requireUser, uploadRule } from './session';

export const api = new Hono<AppEnv>();
api.use('*', requireUser);

// D1 stores UTC as 'YYYY-MM-DD HH:MM:SS'.
const toIso = (value: string) => `${value.replace(' ', 'T')}Z`;

const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

const idList = (value: unknown) =>
  Array.isArray(value) && value.length <= 100 && value.every((x) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set(value as number[])]
    : null;

const routeId = (value: string) => (/^\d+$/.test(value) ? Number(value) : null);

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether a class scope from classScope() allows this class. */
const allowsClass = (classes: string | null, classId: number) =>
  classes === null || (JSON.parse(classes) as number[]).includes(classId);

function parseNewExam(body: any): NewExam | null {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const topicIds = idList(body?.topicIds ?? []);
  const sourceIds = idList(body?.sourceIds ?? []);
  const subjectIds = idList(body?.subjectIds ?? []);
  const chapterIds = idList(body?.chapterIds ?? []);
  const modes: QuestionSetMode[] = ['fixed', 'per_attempt'];
  const types: QuestionType[] = ['mcq', 'written'];
  // Apps before 2.0 send neither: a timed MCQ exam.
  const questionType = body?.questionType ?? 'mcq';
  const timed = body?.timed ?? true;
  if (
    title.length < 1 || title.length > 120
    || !types.includes(questionType) || typeof timed !== 'boolean'
    || !isInt(body.classId, 1, Number.MAX_SAFE_INTEGER) || !subjectIds || !chapterIds
    || !isInt(body.questionCount, 1, 200)
    || !isInt(body.durationMinutes, 1, 240)
    || !(typeof body.negativeMarks === 'number' && body.negativeMarks >= 0 && body.negativeMarks <= 1)
    || !modes.includes(body.questionSetMode)
    || !(body.maxAttempts === null || isInt(body.maxAttempts, 1, 100))
    || !topicIds || !sourceIds
    || !(body.conceptId === undefined || (isInt(body.conceptId, 1, Number.MAX_SAFE_INTEGER) && body.questionSetMode === 'fixed'))
    || !(body.seriesId === undefined || (isInt(body.seriesId, 1, Number.MAX_SAFE_INTEGER) && body.questionSetMode === 'fixed'))
  ) return null;
  // A written exam has nothing to mark wrong.
  const negativeMarks = questionType === 'written' ? 0 : body.negativeMarks;
  return { ...body, title, questionType, timed, negativeMarks, topicIds, sourceIds, subjectIds, chapterIds };
}

const SELF_MARKS: SelfMark[] = ['knew', 'partly', 'missed'];

function parseAnswers(body: any): AnswerChange[] | null {
  const answers = body?.answers ?? [];
  if (!Array.isArray(answers) || answers.length > 200) return null;
  const valid = answers.every((a: any) =>
    isInt(a?.position, 1, 200)
    && (a.selectedOption === null || typeof a.selectedOption === 'string')
    && typeof a.markedForReview === 'boolean'
    && (a.selfMark === undefined || a.selfMark === null || SELF_MARKS.includes(a.selfMark)));
  return valid ? answers : null;
}

type ResultRow = {
  attempt_id: number; exam_id: number; exam_title: string; exam_type: QuestionType; status: AttemptStatus;
  started_at: string; ended_at: string | null; time_taken_seconds: number | null;
  question_count: number; correct_count: number; wrong_count: number; skipped_count: number;
  full_marks: number; score: number; knew_count: number; partly_count: number; missed_count: number;
};

const toResult = (r: ResultRow): AttemptResult => ({
  attemptId: r.attempt_id,
  examId: r.exam_id,
  examTitle: r.exam_title,
  examType: r.exam_type,
  status: r.status,
  startedAt: toIso(r.started_at),
  endedAt: r.ended_at && toIso(r.ended_at),
  timeTakenSeconds: r.time_taken_seconds,
  questionCount: r.question_count,
  correctCount: r.correct_count,
  wrongCount: r.wrong_count,
  skippedCount: r.skipped_count,
  fullMarks: r.full_marks,
  score: r.score,
  knewCount: r.knew_count,
  partlyCount: r.partly_count,
  missedCount: r.missed_count,
});

// userId 0 closes every user's overdue attempts, for admins looking across users.
const expireStatement = (db: D1Database, userId: number) =>
  db.prepare(
    `UPDATE exam_attempt SET status = 'expired', ended_at = deadline_at
     WHERE (?1 = 0 OR user_id = ?1) AND status = 'in_progress' AND deadline_at < datetime('now')`,
  ).bind(userId);

const expireOverdue = (db: D1Database, userId: number) => expireStatement(db, userId).run();

// A self mark is a statement of its own: its trigger refuses it on an MCQ, so it is set only when sent.
const answerStatements = (db: D1Database, attemptId: number, a: AnswerChange) => [
  answerStatement(db, attemptId, a),
  ...(a.selfMark === undefined ? [] : [db.prepare(
    `UPDATE attempt_question SET self_mark = ?3
     WHERE attempt_id = ?1 AND position = ?2 AND self_mark IS NOT ?3`,
  ).bind(attemptId, a.position, a.selfMark)]),
];

const answerStatement = (db: D1Database, attemptId: number, a: AnswerChange) =>
  db.prepare(
    `UPDATE attempt_question
     SET selected_option = ?3,
         answered_at = CASE WHEN ?3 IS NULL THEN NULL
                            WHEN selected_option IS ?3 THEN answered_at
                            ELSE datetime('now') END,
         marked_for_review = ?4
     WHERE attempt_id = ?1 AND position = ?2
       AND (selected_option IS NOT ?3 OR marked_for_review <> ?4)`,
  ).bind(attemptId, a.position, a.selectedOption, a.markedForReview ? 1 : 0);

const finishStatement = (db: D1Database, attemptId: number) =>
  db.prepare(
    `UPDATE exam_attempt
     SET status = CASE WHEN datetime('now') > deadline_at THEN 'expired' ELSE 'submitted' END,
         ended_at = CASE WHEN datetime('now') > deadline_at THEN deadline_at ELSE datetime('now') END
     WHERE id = ?1 AND status = 'in_progress'`,
  ).bind(attemptId);

async function openAttempt(db: D1Database, attemptId: number, userId: number) {
  return db.prepare(`SELECT status FROM exam_attempt WHERE id = ?1 AND user_id = ?2`)
    .bind(attemptId, userId).first<{ status: AttemptStatus }>();
}

api.get('/me', async (c) => {
  const user = await c.env.DB.prepare('SELECT id, display_name, email FROM app_user WHERE id = ?1')
    .bind(c.get('userId')).first<{ id: number; display_name: string; email: string | null }>();
  if (!user) return c.json({ error: 'unauthorized' }, 401);
  const classes = await classScope(c);
  const body: User = {
    id: user.id,
    displayName: user.display_name,
    email: user.email,
    isAdmin: c.get('isAdmin'),
    classIds: classes && JSON.parse(classes),
    menus: c.get('menus'),
    resultUpload: await uploadRule(c),
  };
  return c.json(body);
});

// Topics and source exams that have questions, counted by type within one class when ?class= is given.
api.get('/catalog', async (c) => {
  const classId = Number.parseInt(c.req.query('class') ?? '0', 10) || 0;
  const classes = await classScope(c);
  const [topics, sources, presets] = await c.env.DB.batch<any>([
    c.env.DB.prepare(
      `SELECT t.id, t.slug, t.name, count(*) FILTER (WHERE q.question_type = 'mcq') AS mcq_count,
              count(*) FILTER (WHERE q.question_type = 'written') AS written_count
       FROM topic AS t
       JOIN question_topic AS qt ON qt.topic_id = t.id
       JOIN question AS q ON q.id = qt.question_id AND q.archived_at IS NULL
                          AND (?1 = 0 OR q.class_id = ?1) AND ${inScope('q.class_id', '?2')}
       GROUP BY t.id ORDER BY t.name`,
    ).bind(classId, classes),
    c.env.DB.prepare(
      `SELECT e.id, e.exam_year, e.organization_name, e.exam_title, count(*) FILTER (WHERE q.question_type = 'mcq') AS mcq_count,
              count(*) FILTER (WHERE q.question_type = 'written') AS written_count
       FROM exam_origin AS e
       JOIN question_exam_origin AS m ON m.exam_origin_id = e.id
       JOIN question AS q ON q.id = m.question_id AND q.archived_at IS NULL
                          AND (?1 = 0 OR q.class_id = ?1) AND ${inScope('q.class_id', '?2')}
       GROUP BY e.id ORDER BY e.exam_year DESC, e.organization_name, e.exam_title`,
    ).bind(classId, classes),
    c.env.DB.prepare(
      `SELECT slug, name, question_count, duration_seconds, is_default
       FROM exam_time_preset ORDER BY question_count`,
    ),
  ]);
  const catalog: Catalog = {
    topics: topics.results.map((t) => ({ id: t.id, slug: t.slug, name: t.name, mcqCount: t.mcq_count, writtenCount: t.written_count })),
    sources: sources.results.map((s) => ({
      id: s.id, year: s.exam_year, organization: s.organization_name, title: s.exam_title, mcqCount: s.mcq_count,
      writtenCount: s.written_count,
    })),
    presets: presets.results.map((p) => ({
      slug: p.slug, name: p.name, questionCount: p.question_count,
      durationSeconds: p.duration_seconds, isDefault: p.is_default === 1,
    })),
  };
  c.header('Cache-Control', 'private, max-age=300');
  return c.json(catalog);
});

// Same filter rules as the exam_candidate_question view, for filters that are not saved yet.
api.post('/candidates/count', async (c) => {
  const body = await c.req.json().catch(() => null);
  const topicIds = idList(body?.topicIds ?? []);
  const sourceIds = idList(body?.sourceIds ?? []);
  const subjectIds = idList(body?.subjectIds ?? []);
  const chapterIds = idList(body?.chapterIds ?? []);
  const questionType = body?.questionType ?? 'mcq';
  if (!topicIds || !sourceIds || !subjectIds || !chapterIds || !isInt(body.classId, 1, Number.MAX_SAFE_INTEGER)
      || !['mcq', 'written'].includes(questionType)
      || !allowsClass(await classScope(c), body.classId)) {
    return c.json({ error: 'invalid_filters' }, 400);
  }
  const row = await c.env.DB.prepare(
    `SELECT count(*) AS n FROM question AS q
     WHERE q.question_type = ?6 AND q.archived_at IS NULL AND q.class_id = ?3
       AND (json_array_length(?4) = 0 OR q.subject_id IN (SELECT value FROM json_each(?4)))
       AND (json_array_length(?5) = 0 OR q.chapter_id IN (SELECT value FROM json_each(?5)))
       AND (json_array_length(?1) = 0 OR EXISTS (
            SELECT 1 FROM question_topic AS qt
            WHERE qt.question_id = q.id AND qt.topic_id IN (SELECT value FROM json_each(?1))))
       AND (json_array_length(?2) = 0 OR EXISTS (
            SELECT 1 FROM question_exam_origin AS m
            WHERE m.question_id = q.id AND m.exam_origin_id IN (SELECT value FROM json_each(?2))))`,
  ).bind(JSON.stringify(topicIds), JSON.stringify(sourceIds), body.classId,
    JSON.stringify(subjectIds), JSON.stringify(chapterIds), questionType).first<{ n: number }>();
  return c.json({ count: row!.n });
});

api.get('/exams', async (c) => {
  const userId = c.get('userId');
  await expireOverdue(c.env.DB, userId);
  const { results } = await c.env.DB.prepare(
    `SELECT e.id, e.title, e.question_type, e.timed, e.question_count, e.duration_seconds, e.negative_marks_per_wrong,
            e.question_set_mode, e.max_attempts, e.created_at,
            (SELECT count(*) FROM exam_attempt AS a WHERE a.exam_id = e.id) AS attempt_count,
            (SELECT a.id FROM exam_attempt AS a
             WHERE a.exam_id = e.id AND a.status = 'in_progress') AS active_attempt_id,
            (SELECT name FROM class WHERE id = e.class_id) AS class_name,
            (SELECT json_group_array(s.name) FROM exam_subject_filter AS f
             JOIN subject AS s ON s.id = f.subject_id WHERE f.exam_id = e.id) AS subjects_json,
            (SELECT json_group_array(h.name) FROM exam_chapter_filter AS f
             JOIN chapter AS h ON h.id = f.chapter_id WHERE f.exam_id = e.id) AS chapters_json,
            (SELECT json_group_array(t.name) FROM exam_topic_filter AS f
             JOIN topic AS t ON t.id = f.topic_id WHERE f.exam_id = e.id) AS topics_json,
            (SELECT json_group_array(o.organization_name || ' ' || o.exam_year || ' ' || o.exam_title)
             FROM exam_source_filter AS f
             JOIN exam_origin AS o ON o.id = f.exam_origin_id WHERE f.exam_id = e.id) AS sources_json
     FROM exam AS e
     WHERE e.created_by_user_id = ?1 AND e.archived_at IS NULL AND ${inScope('e.class_id', '?2')}
     ORDER BY e.created_at DESC, e.id DESC`,
  ).bind(userId, await classScope(c)).all<any>();
  const exams: ExamSummary[] = results.map((e) => ({
    id: e.id,
    title: e.title,
    questionType: e.question_type,
    timed: e.timed === 1,
    questionCount: e.question_count,
    durationSeconds: e.duration_seconds,
    negativeMarks: e.negative_marks_per_wrong,
    questionSetMode: e.question_set_mode,
    maxAttempts: e.max_attempts,
    createdAt: toIso(e.created_at),
    attemptCount: e.attempt_count,
    activeAttemptId: e.active_attempt_id,
    className: e.class_name,
    subjects: JSON.parse(e.subjects_json),
    chapters: JSON.parse(e.chapters_json),
    topics: JSON.parse(e.topics_json),
    sources: JSON.parse(e.sources_json),
  }));
  return c.json(exams);
});

api.post('/exams', async (c) => {
  const userId = c.get('userId');
  const exam = parseNewExam(await c.req.json().catch(() => null));
  if (!exam) return c.json({ error: 'invalid_exam' }, 400);
  if (!allowsClass(await classScope(c), exam.classId)) return c.json({ error: 'invalid_filters' }, 400);
  const db = c.env.DB;

  // Selecting from class makes an unknown class insert nothing instead of failing its foreign key.
  const created = await db.prepare(
    `INSERT INTO exam (created_by_user_id, title, question_set_mode, question_count, duration_seconds,
                       negative_marks_per_wrong, max_attempts, class_id, question_type, timed, shuffle_options)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, id, ?9, ?10, ?11 FROM class WHERE id = ?8 RETURNING id`,
  ).bind(userId, exam.title, exam.questionSetMode, exam.questionCount,
    // An untimed exam keeps the longest duration on record; its attempts run for 7 days.
    exam.timed ? exam.durationMinutes * 60 : 14400,
    exam.negativeMarks, exam.maxAttempts, exam.classId, exam.questionType, exam.timed ? 1 : 0,
    exam.questionType === 'mcq' ? 1 : 0).first<{ id: number }>();
  if (!created) return c.json({ error: 'invalid_filters' }, 400);
  const examId = created.id;
  const discard = () => db.prepare('DELETE FROM exam WHERE id = ?1').bind(examId).run();

  const statements = [
    db.prepare('INSERT INTO exam_subject_filter (exam_id, subject_id) SELECT ?1, value FROM json_each(?2)')
      .bind(examId, JSON.stringify(exam.subjectIds)),
    db.prepare('INSERT INTO exam_chapter_filter (exam_id, chapter_id) SELECT ?1, value FROM json_each(?2)')
      .bind(examId, JSON.stringify(exam.chapterIds)),
    db.prepare('INSERT INTO exam_topic_filter (exam_id, topic_id) SELECT ?1, value FROM json_each(?2)')
      .bind(examId, JSON.stringify(exam.topicIds)),
    db.prepare('INSERT INTO exam_source_filter (exam_id, exam_origin_id) SELECT ?1, value FROM json_each(?2)')
      .bind(examId, JSON.stringify(exam.sourceIds)),
  ];
  if (exam.conceptId !== undefined) {
    // A concept's linked questions of the exam's type and class, in random order.
    statements.push(db.prepare(
      `INSERT INTO exam_question (exam_id, position, question_id)
       SELECT ?1, row_number() OVER (), id
       FROM (SELECT q.id FROM concept_question AS cq JOIN question AS q ON q.id = cq.question_id
             WHERE cq.concept_id = ?3 AND q.question_type = ?5 AND q.archived_at IS NULL AND q.class_id = ?4
             ORDER BY random() LIMIT ?2)`,
    ).bind(examId, exam.questionCount, exam.conceptId, exam.classId, exam.questionType));
  } else if (exam.seriesId !== undefined) {
    // The linked questions of every concept in a series, each once, in random order.
    statements.push(db.prepare(
      `INSERT INTO exam_question (exam_id, position, question_id)
       SELECT ?1, row_number() OVER (), id
       FROM (SELECT DISTINCT q.id FROM concept_series_item AS i JOIN concept_question AS cq ON cq.concept_id = i.concept_id
             JOIN question AS q ON q.id = cq.question_id
             WHERE i.series_id = ?3 AND q.question_type = ?5 AND q.archived_at IS NULL AND q.class_id = ?4
             ORDER BY random() LIMIT ?2)`,
    ).bind(examId, exam.questionCount, exam.seriesId, exam.classId, exam.questionType));
  } else if (exam.questionSetMode === 'fixed') {
    statements.push(db.prepare(
      `INSERT INTO exam_question (exam_id, position, question_id)
       SELECT ?1, row_number() OVER (), question_id
       FROM (SELECT question_id FROM exam_candidate_question
             WHERE exam_id = ?1 ORDER BY random() LIMIT ?2)`,
    ).bind(examId, exam.questionCount));
  }
  statements.push(db.prepare(
    exam.questionSetMode === 'fixed'
      ? 'SELECT count(*) AS n FROM exam_question WHERE exam_id = ?1'
      : 'SELECT count(*) AS n FROM exam_candidate_question WHERE exam_id = ?1',
  ).bind(examId));
  let available: number;
  try {
    const results = await db.batch<{ n: number }>(statements);
    available = results[results.length - 1].results[0].n;
  } catch (error) {
    console.warn('Exam filters rejected', errorText(error));
    await discard();
    return c.json({ error: 'invalid_filters' }, 400);
  }

  if (available < exam.questionCount) {
    await discard();
    return c.json({ error: 'not_enough_questions', available }, 422);
  }
  return c.json({ id: examId }, 201);
});

api.delete('/exams/:id', async (c) => {
  const examId = routeId(c.req.param('id'));
  if (examId === null) return c.json({ error: 'not_found' }, 404);
  const { meta } = await c.env.DB.prepare(
    `UPDATE exam SET archived_at = datetime('now')
     WHERE id = ?1 AND created_by_user_id = ?2 AND archived_at IS NULL`,
  ).bind(examId, c.get('userId')).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

api.post('/exams/:id/attempts', async (c) => {
  const examId = routeId(c.req.param('id'));
  if (examId === null) return c.json({ error: 'not_found' }, 404);
  const userId = c.get('userId');
  const db = c.env.DB;
  const classes = await classScope(c);
  if (classes !== null) {
    const exam = await db.prepare(`SELECT 1 FROM exam AS e WHERE e.id = ?1 AND ${inScope('e.class_id', '?2')}`)
      .bind(examId, classes).first();
    if (!exam) return c.json({ error: 'not_found' }, 404);
  }

  // One batch is one round trip and one transaction: close overdue attempts, start an attempt
  // unless one is already in progress, give a new attempt its questions, then name the attempt.
  // The partial unique index allows one in-progress attempt per exam and user,
  // so this subquery names the attempt the second statement inserts or keeps.
  const attemptId = `(SELECT id FROM exam_attempt WHERE exam_id = ?1 AND user_id = ?2 AND status = 'in_progress')`;
  // SQLite reads the source of INSERT ... SELECT before inserting, so this sees no rows of its own.
  const newAttempt = `NOT EXISTS (SELECT 1 FROM attempt_question WHERE attempt_id = ${attemptId})`;
  // A written question has no options: [].
  const options = `coalesce(CASE WHEN e.shuffle_options = 1
      THEN (SELECT json_group_array(value) FROM (SELECT value FROM json_each(q.options_json) ORDER BY random()))
      ELSE q.options_json END, '[]')`;
  let started: D1Result<{ id: number }>[];
  try {
    started = await db.batch<any>([
      expireStatement(db, userId),
      // The start trigger rejects an exam that is archived, someone else's, or out of attempts.
      db.prepare(
        `INSERT INTO exam_attempt (exam_id, user_id, deadline_at, marks_per_correct, negative_marks_per_wrong)
         SELECT id, ?2, datetime('now', CASE WHEN timed = 1 THEN '+' || duration_seconds || ' seconds' ELSE '+7 days' END),
                marks_per_correct, negative_marks_per_wrong
         FROM exam WHERE id = ?1 AND ${attemptId} IS NULL`,
      ).bind(examId, userId),
      db.prepare(
        `INSERT INTO attempt_question (attempt_id, position, question_id, option_order_json)
         SELECT ${attemptId},
                row_number() OVER (ORDER BY CASE WHEN e.shuffle_questions = 1 THEN random() ELSE x.position END),
                x.question_id, ${options}
         FROM exam_question AS x
         JOIN exam AS e ON e.id = x.exam_id AND e.question_set_mode = 'fixed'
         JOIN question AS q ON q.id = x.question_id
         WHERE x.exam_id = ?1 AND ${newAttempt}`,
      ).bind(examId, userId),
      db.prepare(
        `INSERT INTO attempt_question (attempt_id, position, question_id, option_order_json)
         SELECT ${attemptId}, row_number() OVER (ORDER BY random()), x.question_id, ${options}
         FROM (SELECT question_id FROM exam_candidate_question
               WHERE exam_id = ?1 ORDER BY random()
               LIMIT (SELECT question_count FROM exam WHERE id = ?1)) AS x
         JOIN exam AS e ON e.id = ?1 AND e.question_set_mode = 'per_attempt'
         JOIN question AS q ON q.id = x.question_id
         WHERE ${newAttempt}`,
      ).bind(examId, userId),
      db.prepare(`SELECT ${attemptId} AS id`).bind(examId, userId),
    ]);
  } catch (error) {
    const message = errorText(error);
    if (message.includes('attempt limit reached')) return c.json({ error: 'attempt_limit' }, 409);
    if (message.includes('exam is not available')) return c.json({ error: 'not_found' }, 404);
    throw error;
  }
  const attempt = started[4].results[0];
  if (attempt.id === null) return c.json({ error: 'not_found' }, 404);
  return c.json({ attemptId: attempt.id }, started[1].meta.changes ? 201 : 200);
});

// The first size is the default; the client offers the same list.
const HISTORY_PAGE_SIZES = [10, 20, 50, 100];
const STATUSES: AttemptStatus[] = ['in_progress', 'submitted', 'expired'];

// exam=3 and status=submitted narrow the list; either may be left out. size=50 picks the page size.
// Admins also pass user=all for everyone or user=7 for one user; without it they see their own.
api.get('/attempts', async (c) => {
  const userId = c.get('userId');
  const isAdmin = c.get('isAdmin');
  const db = c.env.DB;
  const query = c.req.query();
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const askedSize = Number.parseInt(query.size ?? '', 10);
  const pageSize = HISTORY_PAGE_SIZES.includes(askedSize) ? askedSize : HISTORY_PAGE_SIZES[0];
  const examId = Number.parseInt(query.exam ?? '0', 10) || 0;
  const status = STATUSES.includes(query.status as AttemptStatus) ? query.status : '';
  const asked = query.user === 'all' ? 0 : Number.parseInt(query.user ?? '', 10);
  const scope = isAdmin && Number.isInteger(asked) && asked >= 0 ? asked : userId;
  await expireOverdue(db, scope);
  const classes = await classScope(c);

  const where = `WHERE (?1 = 0 OR r.user_id = ?1) AND (?2 = 0 OR r.exam_id = ?2) AND (?3 = '' OR r.status = ?3)
    AND ${inScope('(SELECT class_id FROM exam WHERE id = r.exam_id)', '?4')}`;
  const [rows, count, exams, users] = await db.batch<any>([
    db.prepare(
      `SELECT r.*, u.display_name AS user_name,
              (SELECT count(*) FROM exam_attempt AS x WHERE x.exam_id = r.exam_id) AS exam_attempt_count
       FROM exam_attempt_result AS r
       JOIN app_user AS u ON u.id = r.user_id ${where}
       ORDER BY r.started_at DESC, r.attempt_id DESC LIMIT ?5 OFFSET ?6`,
    ).bind(scope, examId, status, classes, pageSize, (page - 1) * pageSize),
    db.prepare(`SELECT count(*) AS n FROM exam_attempt_result AS r ${where}`).bind(scope, examId, status, classes),
    db.prepare(
      `SELECT e.id, e.title, u.display_name AS owner_name FROM exam AS e
       JOIN app_user AS u ON u.id = e.created_by_user_id
       WHERE EXISTS (SELECT 1 FROM exam_attempt AS a WHERE a.exam_id = e.id AND (?1 = 0 OR a.user_id = ?1))
         AND ${inScope('e.class_id', '?2')}
       ORDER BY u.display_name, e.title, e.id`,
    ).bind(scope, classes),
    db.prepare(
      `SELECT u.id, u.display_name AS name, u.email FROM app_user AS u
       WHERE ?1 = 1 AND EXISTS (SELECT 1 FROM exam_attempt AS a WHERE a.user_id = u.id)
       ORDER BY u.display_name, u.id`,
    ).bind(isAdmin ? 1 : 0),
  ]);
  const body: HistoryPage = {
    items: rows.results.map((r: ResultRow & { user_id: number; user_name: string; exam_attempt_count: number }) => ({
      ...toResult(r), userId: r.user_id, userName: r.user_name, examAttemptCount: r.exam_attempt_count,
    })),
    total: count.results[0].n,
    page,
    pageSize,
    exams: exams.results.map((e) => ({ id: e.id, title: e.title, ownerName: e.owner_name })),
    users: users.results,
    viewerId: userId,
  };
  return c.json(body);
});

api.get('/attempts/:id', async (c) => {
  const attemptId = routeId(c.req.param('id'));
  if (attemptId === null) return c.json({ error: 'not_found' }, 404);
  const userId = c.get('userId');
  const isAdmin = c.get('isAdmin');
  const db = c.env.DB;
  await expireOverdue(db, isAdmin ? 0 : userId);

  // Admins may review anyone's finished attempt, but not see or answer one still running.
  const attempt = await db.prepare(
    `SELECT a.id, a.exam_id, e.title, e.question_type, e.timed, a.status, a.started_at, a.deadline_at,
            a.marks_per_correct, a.negative_marks_per_wrong, datetime('now') AS now,
            CASE WHEN a.user_id <> ?2 THEN u.display_name END AS owner_name
     FROM exam_attempt AS a JOIN exam AS e ON e.id = a.exam_id JOIN app_user AS u ON u.id = a.user_id
     WHERE a.id = ?1 AND (a.user_id = ?2 OR (?3 = 1 AND a.status <> 'in_progress')) AND ${inScope('e.class_id', '?4')}`,
  ).bind(attemptId, userId, isAdmin ? 1 : 0, await classScope(c)).first<any>();
  if (!attempt) return c.json({ error: 'not_found' }, 404);
  const finished = attempt.status !== 'in_progress';

  const [questions, result] = await db.batch<any>([
    db.prepare(
      `SELECT aq.position, q.prompt, aq.option_order_json, aq.selected_option, aq.marked_for_review,
              aq.self_mark, aq.answer_viewed_at, q.answer, q.explanation
       FROM attempt_question AS aq JOIN question AS q ON q.id = aq.question_id
       WHERE aq.attempt_id = ?1 ORDER BY aq.position`,
    ).bind(attemptId),
    db.prepare('SELECT * FROM exam_attempt_result WHERE attempt_id = ?1').bind(attemptId),
  ]);

  const body: Attempt = {
    id: attempt.id,
    examId: attempt.exam_id,
    examTitle: attempt.title,
    examType: attempt.question_type,
    timed: attempt.timed === 1,
    ownerName: attempt.owner_name,
    status: attempt.status,
    startedAt: toIso(attempt.started_at),
    deadlineAt: toIso(attempt.deadline_at),
    serverNow: toIso(attempt.now),
    marksPerCorrect: attempt.marks_per_correct,
    negativeMarks: attempt.negative_marks_per_wrong,
    questions: questions.results.map((q) => ({
      position: q.position,
      prompt: q.prompt,
      options: JSON.parse(q.option_order_json),
      selectedOption: q.selected_option,
      markedForReview: q.marked_for_review === 1,
      selfMark: q.self_mark,
      answerViewed: q.answer_viewed_at !== null,
      // A written question's answer, once opened, stays open.
      ...(finished || q.answer_viewed_at !== null ? { answer: q.answer, explanation: shownExplanation(q.explanation) } : {}),
    })),
    result: finished ? toResult(result.results[0]) : null,
  };
  return c.json(body);
});

api.put('/attempts/:id/answers', async (c) => {
  const attemptId = routeId(c.req.param('id'));
  if (attemptId === null) return c.json({ error: 'not_found' }, 404);
  const answers = parseAnswers(await c.req.json().catch(() => null));
  if (!answers) return c.json({ error: 'invalid_answers' }, 400);
  const db = c.env.DB;

  const attempt = await openAttempt(db, attemptId, c.get('userId'));
  if (!attempt) return c.json({ error: 'not_found' }, 404);
  if (attempt.status !== 'in_progress') return c.json({ error: 'attempt_closed' }, 409);
  if (answers.length === 0) return c.body(null, 204);

  try {
    await db.batch(answers.flatMap((a) => answerStatements(db, attemptId, a)));
  } catch (error) {
    const message = errorText(error);
    if (message.includes('time is up')) {
      await finishStatement(db, attemptId).run();
      return c.json({ error: 'time_up' }, 409);
    }
    if (message.includes('selected_option must be') || message.includes('self-marked') || message.includes('answer is seen')
        || message.includes('no selected option')) {
      return c.json({ error: 'invalid_answers' }, 400);
    }
    throw error;
  }
  return c.body(null, 204);
});

// Opens a written question's answer during the attempt and records when. MCQ answers stay hidden until the end.
api.post('/attempts/:id/questions/:position/reveal', async (c) => {
  const attemptId = routeId(c.req.param('id'));
  const position = routeId(c.req.param('position'));
  if (attemptId === null || position === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const attempt = await openAttempt(db, attemptId, c.get('userId'));
  if (!attempt) return c.json({ error: 'not_found' }, 404);
  const question = await db.prepare(
    `SELECT q.answer, q.explanation, aq.answer_viewed_at FROM attempt_question AS aq JOIN question AS q ON q.id = aq.question_id
     WHERE aq.attempt_id = ?1 AND aq.position = ?2 AND q.question_type = 'written'`,
  ).bind(attemptId, position).first<{ answer: string; explanation: string | null; answer_viewed_at: string | null }>();
  if (!question) return c.json({ error: 'not_found' }, 404);
  if (attempt.status === 'in_progress' && question.answer_viewed_at === null) {
    try {
      await db.prepare(
        `UPDATE attempt_question SET answer_viewed_at = datetime('now')
         WHERE attempt_id = ?1 AND position = ?2 AND answer_viewed_at IS NULL`,
      ).bind(attemptId, position).run();
    } catch (error) {
      if (!errorText(error).includes('time is up')) throw error;
      await finishStatement(db, attemptId).run();
      return c.json({ error: 'time_up' }, 409);
    }
  }
  return c.json({ answer: question.answer, explanation: shownExplanation(question.explanation) } satisfies RevealedAnswer);
});

api.post('/attempts/:id/submit', async (c) => {
  const attemptId = routeId(c.req.param('id'));
  if (attemptId === null) return c.json({ error: 'not_found' }, 404);
  const answers = parseAnswers(await c.req.json().catch(() => ({})));
  if (!answers) return c.json({ error: 'invalid_answers' }, 400);
  const db = c.env.DB;

  const attempt = await openAttempt(db, attemptId, c.get('userId'));
  if (!attempt) return c.json({ error: 'not_found' }, 404);
  if (attempt.status === 'in_progress') {
    try {
      await db.batch([...answers.flatMap((a) => answerStatements(db, attemptId, a)), finishStatement(db, attemptId)]);
    } catch (error) {
      // Answers sent after the deadline are dropped; the attempt still closes.
      if (!errorText(error).includes('time is up')) throw error;
      await finishStatement(db, attemptId).run();
    }
  }
  const result = await db.prepare('SELECT * FROM exam_attempt_result WHERE attempt_id = ?1')
    .bind(attemptId).first<ResultRow>();
  return c.json(toResult(result!));
});

// Report: correct, wrong and skipped MCQ answers per subject, chapter and topic (written exams are
// self-marked and left out), over finished attempts only (a running attempt's answers are not marked yet). Admins pass user=all or
// user=7; everyone else always sees their own.
const REPORT_COUNTS = `
  count(*) AS seen_count,
  count(*) FILTER (WHERE r.selected_option = r.answer) AS correct_count,
  count(*) FILTER (WHERE r.selected_option <> r.answer) AS wrong_count,
  count(*) FILTER (WHERE r.selected_option IS NULL) AS skipped_count,
  round(100.0 * count(*) FILTER (WHERE r.selected_option = r.answer)
        / NULLIF(count(*) FILTER (WHERE r.selected_option IS NOT NULL), 0), 1) AS accuracy_percent`;
// Weakest first; rows with nothing answered go last.
const REPORT_ORDER = 'ORDER BY accuracy_percent IS NULL, accuracy_percent, wrong_count DESC, seen_count DESC';

api.get('/report', async (c) => {
  const userId = c.get('userId');
  const isAdmin = c.get('isAdmin');
  const db = c.env.DB;
  const query = c.req.query();
  const asked = query.user === 'all' ? 0 : Number.parseInt(query.user ?? '', 10);
  const scope = isAdmin && Number.isInteger(asked) && asked >= 0 ? asked : userId;
  await expireOverdue(db, scope);
  const classes = await classScope(c);

  // ?2 is the viewer's class scope: answers to questions of other classes, and attempts at exams of
  // other classes, are left out.
  const answers = `WITH r AS (
    SELECT aq.selected_option, q.answer, q.id AS question_id, q.class_id, q.subject_id, q.chapter_id
    FROM exam_attempt AS a
    JOIN attempt_question AS aq ON aq.attempt_id = a.id
    JOIN question AS q ON q.id = aq.question_id AND q.question_type = 'mcq'
    WHERE a.status <> 'in_progress' AND (?1 = 0 OR a.user_id = ?1) AND ${inScope('q.class_id', '?2')})`;
  const [totals, subjects, chapters, topics, users] = await db.batch<any>([
    db.prepare(
      `${answers} SELECT ${REPORT_COUNTS},
         (SELECT count(*) FROM exam_attempt AS a WHERE a.status <> 'in_progress' AND (?1 = 0 OR a.user_id = ?1)
            AND (SELECT question_type FROM exam WHERE id = a.exam_id) = 'mcq'
            AND ${inScope('(SELECT class_id FROM exam WHERE id = a.exam_id)', '?2')}) AS attempts
       FROM r`,
    ).bind(scope, classes),
    db.prepare(
      `${answers} SELECT s.id, s.name, k.id AS class_id, k.name AS class_name, NULL AS subject_id, NULL AS subject_name,
         ${REPORT_COUNTS}
       FROM r JOIN subject AS s ON s.id = r.subject_id JOIN class AS k ON k.id = s.class_id
       GROUP BY s.id ${REPORT_ORDER}`,
    ).bind(scope, classes),
    db.prepare(
      `${answers} SELECT h.id, h.name, k.id AS class_id, k.name AS class_name, s.id AS subject_id, s.name AS subject_name,
         ${REPORT_COUNTS}
       FROM r JOIN chapter AS h ON h.id = r.chapter_id JOIN subject AS s ON s.id = h.subject_id
       JOIN class AS k ON k.id = s.class_id
       GROUP BY h.id ${REPORT_ORDER}`,
    ).bind(scope, classes),
    db.prepare(
      `${answers} SELECT t.id, t.name, k.id AS class_id, k.name AS class_name, s.id AS subject_id, s.name AS subject_name,
         ${REPORT_COUNTS}
       FROM r JOIN question_subject_topic AS qt ON qt.question_id = r.question_id
       JOIN subject_topic AS t ON t.id = qt.subject_topic_id JOIN subject AS s ON s.id = t.subject_id
       JOIN class AS k ON k.id = s.class_id
       GROUP BY t.id ${REPORT_ORDER}`,
    ).bind(scope, classes),
    db.prepare(
      `SELECT u.id, u.display_name AS name, u.email FROM app_user AS u
       WHERE ?1 = 1 AND EXISTS (SELECT 1 FROM exam_attempt AS a WHERE a.user_id = u.id AND a.status <> 'in_progress')
       ORDER BY u.display_name, u.id`,
    ).bind(isAdmin ? 1 : 0),
  ]);
  const row = (r: any): ReportRow => ({
    id: r.id,
    name: r.name,
    classId: r.class_id,
    className: r.class_name,
    subjectId: r.subject_id,
    subjectName: r.subject_name,
    seenCount: r.seen_count,
    correctCount: r.correct_count,
    wrongCount: r.wrong_count,
    skippedCount: r.skipped_count,
    accuracyPercent: r.accuracy_percent,
  });
  const total = totals.results[0];
  const body: Report = {
    totals: {
      attempts: total.attempts,
      seenCount: total.seen_count,
      correctCount: total.correct_count,
      wrongCount: total.wrong_count,
      skippedCount: total.skipped_count,
    },
    subjects: subjects.results.map(row),
    chapters: chapters.results.map(row),
    topics: topics.results.map(row),
    users: users.results,
  };
  return c.json(body);
});

// The answers behind one report count. group=subject|chapter|topic with id=N, or group=all;
// result=wrong|skipped. Same scope rules as /report, and finished attempts only, so a running
// exam's answer key is never shown.
const REPORT_QUESTIONS_PAGE_SIZE = 10;

api.get('/report/questions', async (c) => {
  const userId = c.get('userId');
  const isAdmin = c.get('isAdmin');
  const db = c.env.DB;
  const query = c.req.query();
  const asked = query.user === 'all' ? 0 : Number.parseInt(query.user ?? '', 10);
  const scope = isAdmin && Number.isInteger(asked) && asked >= 0 ? asked : userId;
  const group = ['subject', 'chapter', 'topic', 'all'].includes(query.group) ? query.group : null;
  const id = Number.parseInt(query.id ?? '0', 10) || 0;
  const result = query.result === 'wrong' || query.result === 'skipped' ? query.result : null;
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  if (!group || !result || (group !== 'all' && !id)) return c.json({ error: 'invalid' }, 400);

  // Every form names ?2, so both statements bind the same parameters.
  const inGroup = {
    all: '?2 = ?2',
    subject: 'q.subject_id = ?2',
    chapter: 'q.chapter_id = ?2',
    topic: 'EXISTS (SELECT 1 FROM question_subject_topic AS st WHERE st.question_id = q.id AND st.subject_topic_id = ?2)',
  }[group];
  const outcome = result === 'wrong' ? 'aq.selected_option <> q.answer' : 'aq.selected_option IS NULL';
  const from = `FROM exam_attempt AS a
    JOIN attempt_question AS aq ON aq.attempt_id = a.id
    JOIN question AS q ON q.id = aq.question_id AND q.question_type = 'mcq'
    JOIN exam AS e ON e.id = a.exam_id
    JOIN app_user AS u ON u.id = a.user_id
    WHERE a.status <> 'in_progress' AND (?1 = 0 OR a.user_id = ?1) AND ${inGroup} AND ${outcome}
      AND ${inScope('q.class_id', '?3')}`;
  const classes = await classScope(c);
  const [rows, count] = await db.batch<any>([
    db.prepare(
      `SELECT a.id AS attempt_id, e.title, coalesce(aq.answered_at, a.ended_at) AS at, u.display_name AS user_name,
              q.prompt, aq.option_order_json, aq.selected_option, q.answer, q.explanation
       ${from}
       ORDER BY a.started_at DESC, aq.position LIMIT ?4 OFFSET ?5`,
    ).bind(scope, id, classes, REPORT_QUESTIONS_PAGE_SIZE, (page - 1) * REPORT_QUESTIONS_PAGE_SIZE),
    db.prepare(`SELECT count(*) AS n ${from}`).bind(scope, id, classes),
  ]);
  const body: ReportQuestionPage = {
    items: rows.results.map((r) => ({
      attemptId: r.attempt_id,
      examTitle: r.title,
      answeredAt: toIso(r.at),
      userName: r.user_name,
      prompt: r.prompt,
      options: JSON.parse(r.option_order_json),
      selectedOption: r.selected_option,
      answer: r.answer,
      explanation: shownExplanation(r.explanation),
    })),
    total: count.results[0].n,
    page,
    pageSize: REPORT_QUESTIONS_PAGE_SIZE,
  };
  return c.json(body);
});

api.get('/stats/topics', async (c) => {
  const userId = c.get('userId');
  await expireOverdue(c.env.DB, userId);
  // The user_topic_performance view, limited to questions of the classes this user may see.
  // The tags practised most recently come first.
  const { results } = await c.env.DB.prepare(
    `SELECT t.slug, t.name, max(coalesce(a.ended_at, a.started_at)) AS last_at,
            count(*) AS question_count,
            count(*) FILTER (WHERE aq.selected_option IS NOT NULL) AS answered_count,
            count(*) FILTER (WHERE aq.selected_option = q.answer) AS correct_count,
            round(100.0 * count(*) FILTER (WHERE aq.selected_option = q.answer)
                  / NULLIF(count(*) FILTER (WHERE aq.selected_option IS NOT NULL), 0), 1) AS accuracy_percent
     FROM exam_attempt AS a
     JOIN attempt_question AS aq ON aq.attempt_id = a.id
     JOIN question AS q ON q.id = aq.question_id AND q.question_type = 'mcq'
     JOIN question_topic AS qt ON qt.question_id = q.id
     JOIN topic AS t ON t.id = qt.topic_id
     WHERE a.user_id = ?1 AND a.status <> 'in_progress' AND ${inScope('q.class_id', '?2')}
     GROUP BY t.id
     ORDER BY last_at DESC, t.name`,
  ).bind(userId, await classScope(c)).all<any>();
  const stats: TopicPerformance[] = results.map((t) => ({
    slug: t.slug,
    name: t.name,
    questionCount: t.question_count,
    answeredCount: t.answered_count,
    correctCount: t.correct_count,
    accuracyPercent: t.accuracy_percent,
    lastPractisedAt: toIso(t.last_at),
  }));
  return c.json(stats);
});
