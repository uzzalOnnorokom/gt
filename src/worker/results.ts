import { Hono } from 'hono';
import type { ResultUpload, UploadResult } from '../shared/types';
import { type AppEnv, classScope, d1Time, requireUser, uploadRule } from './session';

// Results taken in the Android app (migration 0012). The phone sends each finished attempt with its exam,
// and they are stored like attempts taken on the site, under new ids. device_upload remembers which phone
// row became which, so a resent attempt is not stored twice, and later attempts at the same exam join it.
export const results = new Hono<AppEnv>();
results.use('*', requireUser);

const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const ids = (value: unknown) =>
  Array.isArray(value) && value.length <= 200 && value.every((x) => isInt(x, 1, Number.MAX_SAFE_INTEGER)) ? value as number[] : null;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Checks the shape of an upload and returns it with D1 times, or null. */
function parse(body: any): ResultUpload | null {
  const exam = body?.exam;
  const attempt = body?.attempt;
  const time = (value: unknown) => d1Time(value);
  if (typeof body?.deviceId !== 'string' || body.deviceId.length < 8 || body.deviceId.length > 64) return null;
  if (!exam || !attempt || !Array.isArray(attempt.questions) || attempt.questions.length < 1 || attempt.questions.length > 200) return null;
  const lists = [ids(exam.subjectIds), ids(exam.chapterIds), ids(exam.topicIds), ids(exam.sourceIds), ids(exam.questionIds)];
  const [createdAt, startedAt, deadlineAt, endedAt] = [exam.createdAt, attempt.startedAt, attempt.deadlineAt, attempt.endedAt].map(time);
  if (
    lists.some((list) => !list) || !createdAt || !startedAt || !deadlineAt || !endedAt
    || !isInt(exam.localId, 1, Number.MAX_SAFE_INTEGER) || !isInt(attempt.localId, 1, Number.MAX_SAFE_INTEGER)
    || typeof exam.title !== 'string' || !exam.title.trim() || exam.title.length > 120
    || !isInt(exam.classId, 1, Number.MAX_SAFE_INTEGER)
    || !['fixed', 'per_attempt'].includes(exam.questionSetMode)
    || !isInt(exam.questionCount, 1, 200) || !isInt(exam.durationSeconds, 60, 14400)
    || !(exam.maxAttempts === null || isInt(exam.maxAttempts, 1, 100))
    || !['submitted', 'expired'].includes(attempt.status)
    // Apps before 2.0 send neither: a timed MCQ exam.
    || !(exam.questionType === undefined || ['mcq', 'written'].includes(exam.questionType))
    || !(exam.timed === undefined || typeof exam.timed === 'boolean')
  ) return null;
  const written = exam.questionType === 'written';
  const questions = attempt.questions.map((q: any) => {
    if (!isInt(q?.position, 1, 200) || !isInt(q.questionId, 1, Number.MAX_SAFE_INTEGER)) return null;
    if (!Array.isArray(q.optionOrder) || !q.optionOrder.every((o: unknown) => typeof o === 'string')) return null;
    const selected = typeof q.selectedOption === 'string' ? q.selectedOption : null;
    if (selected !== null && !q.optionOrder.includes(selected)) return null;
    // The table requires an answer time exactly when there is an answer.
    const answeredAt = selected === null ? null : time(q.answeredAt) ?? endedAt;
    // A written question's mark needs its answer opened; only written questions carry either.
    const selfMark = written && ['knew', 'partly', 'missed'].includes(q.selfMark) ? q.selfMark : null;
    const answerViewedAt = written ? time(q.answerViewedAt) ?? (selfMark ? endedAt : null) : null;
    return { position: q.position, questionId: q.questionId, optionOrder: q.optionOrder, selectedOption: selected,
      answeredAt, markedForReview: q.markedForReview === true, selfMark, answerViewedAt };
  });
  if (questions.some((q: unknown) => q === null)) return null;
  return {
    deviceId: body.deviceId,
    exam: { ...exam, title: exam.title.trim(), questionType: written ? 'written' : 'mcq', timed: exam.timed ?? true,
      createdAt, archivedAt: time(exam.archivedAt),
      subjectIds: lists[0]!, chapterIds: lists[1]!, topicIds: lists[2]!, sourceIds: lists[3]!, questionIds: lists[4]! },
    attempt: { ...attempt, startedAt, deadlineAt,
      // An expired attempt ends at its deadline, as on the site.
      endedAt: attempt.status === 'expired' ? deadlineAt : endedAt, questions },
  };
}

results.post('/upload', async (c) => {
  const upload = parse(await c.req.json().catch(() => null));
  if (!upload) return c.json({ error: 'invalid' }, 400);
  const userId = c.get('userId');
  const db = c.env.DB;
  const { deviceId, exam, attempt } = upload;
  const reject = (reason: string) => c.json({ rejected: reason } satisfies UploadResult, 409);

  const ref = (kind: 'exam' | 'attempt') =>
    `(SELECT cloud_id FROM device_upload WHERE device_id = ?1 AND kind = '${kind}' AND local_id = ?2)`;
  const known = await db.prepare(
    `SELECT (SELECT cloud_id FROM device_upload WHERE device_id = ?1 AND kind = 'attempt' AND local_id = ?3 AND user_id = ?4) AS attempt_id,
            (SELECT d.cloud_id FROM device_upload AS d JOIN exam AS e ON e.id = d.cloud_id
             WHERE d.device_id = ?1 AND d.kind = 'exam' AND d.local_id = ?2 AND d.user_id = ?4) AS exam_id,
            (SELECT count(*) FROM device_upload WHERE device_id = ?1 AND kind = 'exam' AND local_id = ?2) AS exam_mapped`,
  ).bind(deviceId, exam.localId, attempt.localId, userId).first<{ attempt_id: number | null; exam_id: number | null; exam_mapped: number }>();
  // Already stored: the reply to an earlier upload was lost.
  if (known!.attempt_id !== null && known!.exam_id !== null) {
    return c.json({ examId: known!.exam_id, attemptId: known!.attempt_id } satisfies UploadResult);
  }

  // The rule is checked here too; the app only sends what its copy of the rule allows.
  const rule = await uploadRule(c);
  if (!rule) return c.json({ error: 'upload_not_allowed' }, 403);
  const from = rule.from && d1Time(rule.from);
  const to = rule.to && d1Time(rule.to);
  if ((from && attempt.startedAt < from) || (to && attempt.startedAt > to)) return c.json({ error: 'outside_upload_range' }, 403);
  const classes = await classScope(c);
  if (classes !== null && !(JSON.parse(classes) as number[]).includes(exam.classId)) return reject('class_not_allowed');

  const examRef = ref('exam');
  const attemptRef = ref('attempt').replace('?2', '?3');
  const statements: D1PreparedStatement[] = [];
  if (known!.exam_id === null) {
    // A mapping whose exam an admin has since deleted is replaced by a new copy of the exam.
    if (known!.exam_mapped) {
      statements.push(db.prepare(`DELETE FROM device_upload WHERE device_id = ?1 AND kind = 'exam' AND local_id = ?2`)
        .bind(deviceId, exam.localId));
    }
    statements.push(
      db.prepare(
        `INSERT INTO exam (created_by_user_id, title, question_set_mode, question_count, duration_seconds, marks_per_correct,
                           negative_marks_per_wrong, shuffle_questions, shuffle_options, max_attempts, class_id, created_at,
                           question_type, timed)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
      ).bind(userId, exam.title, exam.questionSetMode, exam.questionCount, exam.durationSeconds, exam.marksPerCorrect,
        exam.negativeMarks, exam.shuffleQuestions ? 1 : 0, exam.shuffleOptions ? 1 : 0, exam.maxAttempts, exam.classId, exam.createdAt,
        exam.questionType, exam.timed ? 1 : 0),
      // The batch is one transaction, so the newest exam is the one just inserted.
      db.prepare(`INSERT INTO device_upload (device_id, kind, local_id, cloud_id, user_id)
                  VALUES (?1, 'exam', ?2, (SELECT max(id) FROM exam), ?3)`).bind(deviceId, exam.localId, userId),
      ...([['exam_subject_filter', 'subject_id', exam.subjectIds], ['exam_chapter_filter', 'chapter_id', exam.chapterIds],
        ['exam_topic_filter', 'topic_id', exam.topicIds], ['exam_source_filter', 'exam_origin_id', exam.sourceIds]] as const)
        .filter(([, , list]) => list.length)
        .map(([table, column, list]) => db.prepare(`INSERT INTO ${table} (exam_id, ${column}) SELECT ${examRef}, value FROM json_each(?3)`)
          .bind(deviceId, exam.localId, JSON.stringify(list))),
    );
    if (exam.questionSetMode === 'fixed' && exam.questionIds.length) {
      statements.push(db.prepare(
        `INSERT INTO exam_question (exam_id, position, question_id) SELECT ${examRef}, key + 1, value FROM json_each(?3)`,
      ).bind(deviceId, exam.localId, JSON.stringify(exam.questionIds)));
    }
  }
  // Attempts start in progress (the start trigger checks the exam and the attempt limit), get their answers,
  // and are then closed, as on the site.
  const rows = attempt.questions.map((q) => ({ ...q, optionOrder: JSON.stringify(q.optionOrder), markedForReview: q.markedForReview ? 1 : 0 }));
  statements.push(
    db.prepare(
      `INSERT INTO exam_attempt (exam_id, user_id, status, started_at, deadline_at, marks_per_correct, negative_marks_per_wrong)
       SELECT ${examRef}, ?4, 'in_progress', ?5, ?6, ?7, ?8`,
    ).bind(deviceId, exam.localId, null, userId, attempt.startedAt, attempt.deadlineAt, attempt.marksPerCorrect, attempt.negativeMarks),
    db.prepare(`INSERT INTO device_upload (device_id, kind, local_id, cloud_id, user_id)
                VALUES (?1, 'attempt', ?3, (SELECT max(id) FROM exam_attempt), ?4)`).bind(deviceId, null, attempt.localId, userId),
    db.prepare(
      `INSERT INTO attempt_question (attempt_id, position, question_id, option_order_json, selected_option, answered_at, marked_for_review,
                                    self_mark, answer_viewed_at)
       SELECT ${attemptRef}, value ->> '$.position', value ->> '$.questionId', value ->> '$.optionOrder',
              value ->> '$.selectedOption', value ->> '$.answeredAt', value ->> '$.markedForReview',
              value ->> '$.selfMark', value ->> '$.answerViewedAt'
       FROM json_each(?4)`,
    ).bind(deviceId, null, attempt.localId, JSON.stringify(rows)),
    db.prepare(`UPDATE exam_attempt SET status = ?4, ended_at = ?5 WHERE id = ${attemptRef}`)
      .bind(deviceId, null, attempt.localId, attempt.status, attempt.endedAt),
  );
  if (exam.archivedAt) {
    statements.push(db.prepare(`UPDATE exam SET archived_at = ?3 WHERE id = ${examRef} AND archived_at IS NULL`)
      .bind(deviceId, exam.localId, exam.archivedAt));
  }
  statements.push(db.prepare(`SELECT ${examRef} AS exam_id, ${attemptRef} AS attempt_id`).bind(deviceId, exam.localId, attempt.localId));

  let stored: { exam_id: number; attempt_id: number };
  try {
    const out = await db.batch<{ exam_id: number; attempt_id: number }>(statements);
    stored = out[out.length - 1].results[0];
  } catch (error) {
    const message = errorText(error);
    // Two uploads of the same attempt at once: the other one stored it.
    if (message.includes('UNIQUE') || message.includes('PRIMARY KEY')) {
      const again = await db.prepare(`SELECT ${examRef} AS exam_id, ${attemptRef} AS attempt_id`)
        .bind(deviceId, exam.localId, attempt.localId).first<{ exam_id: number | null; attempt_id: number | null }>();
      if (again?.exam_id && again.attempt_id) return c.json({ examId: again.exam_id, attemptId: again.attempt_id } satisfies UploadResult);
    }
    // The rest cannot succeed on a retry: an unknown question, an exam deleted on the site, the attempt limit.
    console.warn('Result upload rejected', message);
    if (message.includes('attempt limit reached')) return reject('attempt_limit');
    if (message.includes('exam is not available')) return reject('exam_not_available');
    return reject('invalid_data');
  }
  return c.json({ examId: stored.exam_id, attemptId: stored.attempt_id } satisfies UploadResult, 201);
});
