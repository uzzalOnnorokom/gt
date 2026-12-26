import type { Database } from '@sqlite.org/sqlite-wasm';
import type { ResultUpload, UploadRule } from '../shared/types';
import { getMeta, setMeta } from './db';

// Finished attempts on the phone that go to the site (POST /api/results/upload). local_upload holds the
// site's ids for what was sent; an attempt without a row there has not been sent yet.

const NOT_SENT = `NOT EXISTS (SELECT 1 FROM local_upload AS u WHERE u.kind = 'attempt' AND u.local_id = a.id)`;

/** A random id for this install, so the site can tell which phone an exam or attempt id belongs to. */
function deviceId(db: Database) {
  let id = getMeta(db, 'device_id');
  if (!id) {
    id = crypto.randomUUID();
    setMeta(db, 'device_id', id);
  }
  return id;
}

const d1Time = (iso: string | null) => (iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 19) : null);

export function waitingResults(db: Database, userId: number | null) {
  if (userId === null) return 0;
  return Number(db.selectValue(
    `SELECT count(*) FROM exam_attempt AS a WHERE a.user_id = ?1 AND a.status <> 'in_progress' AND ${NOT_SENT}`, [userId],
  ));
}

export function pendingUploads(db: Database, userId: number, rule: UploadRule, limit: number): ResultUpload[] {
  const attempts = db.exec({
    sql: `SELECT a.*, e.title, e.class_id, e.question_type, e.timed, e.question_set_mode, e.question_count, e.duration_seconds,
                 e.marks_per_correct AS exam_marks, e.negative_marks_per_wrong AS exam_negative, e.shuffle_questions,
                 e.shuffle_options, e.max_attempts, e.created_at AS exam_created_at, e.archived_at AS exam_archived_at
          FROM exam_attempt AS a JOIN exam AS e ON e.id = a.exam_id
          WHERE a.user_id = ?1 AND a.status <> 'in_progress' AND ${NOT_SENT}
            AND (?2 IS NULL OR a.started_at >= ?2) AND (?3 IS NULL OR a.started_at <= ?3)
          ORDER BY a.id LIMIT ?4`,
    bind: [userId, d1Time(rule.from), d1Time(rule.to), limit],
    rowMode: 'object',
    returnValue: 'resultRows',
  }) as Record<string, any>[];
  const list = (sql: string, id: number) => db.selectValues(sql, [id]) as number[];
  return attempts.map((a) => ({
    deviceId: deviceId(db),
    exam: {
      localId: a.exam_id,
      title: a.title,
      classId: a.class_id,
      questionType: a.question_type,
      timed: a.timed === 1,
      questionSetMode: a.question_set_mode,
      questionCount: a.question_count,
      durationSeconds: a.duration_seconds,
      marksPerCorrect: a.exam_marks,
      negativeMarks: a.exam_negative,
      shuffleQuestions: a.shuffle_questions === 1,
      shuffleOptions: a.shuffle_options === 1,
      maxAttempts: a.max_attempts,
      createdAt: a.exam_created_at,
      archivedAt: a.exam_archived_at,
      subjectIds: list('SELECT subject_id FROM exam_subject_filter WHERE exam_id = ?1', a.exam_id),
      chapterIds: list('SELECT chapter_id FROM exam_chapter_filter WHERE exam_id = ?1', a.exam_id),
      topicIds: list('SELECT topic_id FROM exam_topic_filter WHERE exam_id = ?1', a.exam_id),
      sourceIds: list('SELECT exam_origin_id FROM exam_source_filter WHERE exam_id = ?1', a.exam_id),
      questionIds: list('SELECT question_id FROM exam_question WHERE exam_id = ?1 ORDER BY position', a.exam_id),
    },
    attempt: {
      localId: a.id,
      status: a.status,
      startedAt: a.started_at,
      deadlineAt: a.deadline_at,
      endedAt: a.ended_at,
      marksPerCorrect: a.marks_per_correct,
      negativeMarks: a.negative_marks_per_wrong,
      questions: (db.exec({
        sql: `SELECT position, question_id, option_order_json, selected_option, answered_at, marked_for_review,
                     self_mark, answer_viewed_at
              FROM attempt_question WHERE attempt_id = ?1 ORDER BY position`,
        bind: [a.id],
        rowMode: 'object',
        returnValue: 'resultRows',
      }) as Record<string, any>[]).map((q) => ({
        position: q.position,
        questionId: q.question_id,
        optionOrder: JSON.parse(q.option_order_json),
        selectedOption: q.selected_option,
        answeredAt: q.answered_at,
        markedForReview: q.marked_for_review === 1,
        selfMark: q.self_mark,
        answerViewedAt: q.answer_viewed_at,
      })),
    },
  }));
}

export function markUploaded(db: Database, examId: number, attemptId: number, cloudExamId: number | null, cloudAttemptId: number) {
  db.transaction(() => {
    if (cloudExamId !== null) {
      db.exec({
        sql: `INSERT INTO local_upload (kind, local_id, cloud_id) VALUES ('exam', ?1, ?2)
              ON CONFLICT (kind, local_id) DO UPDATE SET cloud_id = excluded.cloud_id`,
        bind: [examId, cloudExamId],
      });
    }
    db.exec({
      sql: `INSERT INTO local_upload (kind, local_id, cloud_id) VALUES ('attempt', ?1, ?2)
            ON CONFLICT (kind, local_id) DO UPDATE SET cloud_id = excluded.cloud_id`,
      bind: [attemptId, cloudAttemptId],
    });
  });
}
