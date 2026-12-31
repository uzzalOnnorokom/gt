import { Hono } from 'hono';
import { type AllowedEmail, BANK_MENUS, type UploadedPage } from '../shared/types';
import { newOfflineCode, newOfflineSalt, offlineCodeHash } from '../shared/offlineCode';
import { type AppEnv, adminEmails, d1Time, isoTime, requireAdmin, requireUser } from './session';

// Admins manage who may sign in. The main admins come from ADMIN_EMAILS and are always allowed; an admin may make
// any allowed email an admin too (allowed_email.is_admin, migration 0023).
export const access = new Hono<AppEnv>();
access.use('*', requireUser, requireAdmin);

const MAX_EMAILS_PER_REQUEST = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const toIso = (value: string) => `${value.replace(' ', 'T')}Z`;

access.get('/allowed-emails', async (c) => {
  const admins = adminEmails(c.env);
  const { results } = await c.env.DB.prepare(
    `SELECT e.email, e.created_at, adder.display_name AS added_by,
            (SELECT u.display_name FROM app_user AS u WHERE lower(u.email) = e.email) AS user_name,
            (SELECT json_group_array(k.class_id) FROM allowed_email_class AS k WHERE k.email = e.email) AS classes_json,
            (SELECT json_group_array(m.menu) FROM allowed_email_menu AS m WHERE m.email = e.email) AS menus_json,
            e.upload_enabled, e.upload_from, e.upload_to, e.sync_hold_at, e.offline_code, e.is_admin
     FROM (SELECT email, created_at, added_by_user_id, upload_enabled, upload_from, upload_to, sync_hold_at, offline_code, is_admin
           FROM allowed_email
           UNION ALL SELECT value, NULL, NULL, 1, NULL, NULL, NULL, NULL, 1 FROM json_each(?1)) AS e
     LEFT JOIN app_user AS adder ON adder.id = e.added_by_user_id
     ORDER BY e.created_at IS NOT NULL, e.created_at DESC, e.email`,
  ).bind(JSON.stringify(admins)).all<any>();
  // An admin email that is also on the list shows once, as an admin.
  const seen = new Set<string>();
  const emails: AllowedEmail[] = [];
  for (const r of results) {
    if (seen.has(r.email)) continue;
    seen.add(r.email);
    const isAdmin = admins.includes(r.email) || r.is_admin === 1;
    emails.push({
      email: r.email,
      isAdmin,
      mainAdmin: admins.includes(r.email),
      addedAt: r.created_at && toIso(r.created_at),
      addedBy: r.added_by,
      userName: r.user_name,
      classIds: JSON.parse(r.classes_json),
      menus: isAdmin ? [...BANK_MENUS] : JSON.parse(r.menus_json),
      syncHeldSince: r.sync_hold_at && isoTime(r.sync_hold_at),
      upload: {
        enabled: r.upload_enabled === 1,
        from: r.upload_from && isoTime(r.upload_from),
        to: r.upload_to && isoTime(r.upload_to),
      },
      offlineCode: isAdmin ? null : r.offline_code,
    });
  }
  return c.json(emails);
});

access.post('/allowed-emails', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!Array.isArray(body?.emails) || body.emails.length > MAX_EMAILS_PER_REQUEST) return c.json({ error: 'invalid' }, 400);
  const emails = [...new Set<string>(body.emails.map((e: unknown) => String(e ?? '').trim().toLowerCase()).filter(Boolean))];
  const valid = emails.filter((e) => EMAIL.test(e) && e.length <= 254);
  const invalid = emails.filter((e) => !valid.includes(e));
  let added = 0;
  if (valid.length) {
    const { meta } = await c.env.DB.prepare(
      `INSERT INTO allowed_email (email, added_by_user_id) SELECT value, ?2 FROM json_each(?1)
       WHERE true ON CONFLICT DO NOTHING`,
    ).bind(JSON.stringify(valid), c.get('userId')).run();
    added = meta.changes;
  }
  return c.json({ added, invalid });
});

// An admin is taken off the list only after they stop being an admin.
access.delete('/allowed-emails/:email', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const row = await c.env.DB.prepare('SELECT is_admin FROM allowed_email WHERE email = ?1').bind(email).first<{ is_admin: number }>();
  if (row?.is_admin === 1) return c.json({ error: 'admin' }, 409);
  const { meta } = await c.env.DB.prepare('DELETE FROM allowed_email WHERE email = ?1').bind(email).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

// Makes an allowed email an admin ({ admin: true }) or takes that back ({ admin: false }). The main admins
// (ADMIN_EMAILS) cannot be changed here, and nobody takes away their own admin, so the site always has one.
// A new admin's offline code goes: admins open the app with Google.
access.put('/allowed-emails/:email/admin', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  if (typeof body?.admin !== 'boolean') return c.json({ error: 'invalid' }, 400);
  if (adminEmails(c.env).includes(email)) return c.json({ error: 'main_admin' }, 400);
  const me = await c.env.DB.prepare('SELECT lower(email) AS email FROM app_user WHERE id = ?1').bind(c.get('userId')).first<{ email: string | null }>();
  if (!body.admin && me?.email === email) return c.json({ error: 'self' }, 400);
  const { meta } = await c.env.DB.prepare(
    body.admin
      ? 'UPDATE allowed_email SET is_admin = 1, offline_code = NULL, offline_code_salt = NULL, offline_code_hash = NULL WHERE email = ?1'
      : 'UPDATE allowed_email SET is_admin = 0 WHERE email = ?1',
  ).bind(email).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

// The classes an allowed email may use. An empty list means every class.
access.put('/allowed-emails/:email/classes', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  const ids = body?.classIds;
  if (!Array.isArray(ids) || ids.length > 100 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    return c.json({ error: 'invalid' }, 400);
  }
  const db = c.env.DB;
  if (!await db.prepare('SELECT 1 FROM allowed_email WHERE email = ?1').bind(email).first()) {
    return c.json({ error: 'not_found' }, 404);
  }
  // Unknown classes are skipped rather than failing the foreign key.
  await db.batch([
    db.prepare('DELETE FROM allowed_email_class WHERE email = ?1').bind(email),
    db.prepare(
      `INSERT INTO allowed_email_class (email, class_id)
       SELECT ?1, id FROM class WHERE id IN (SELECT value FROM json_each(?2)) ON CONFLICT DO NOTHING`,
    ).bind(email, JSON.stringify(ids)),
  ]);
  return c.body(null, 204);
});

// The question bank menus an allowed email may use, each with everything in it.
access.put('/allowed-emails/:email/menus', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  const menus = body?.menus;
  if (!Array.isArray(menus) || !menus.every((m) => BANK_MENUS.includes(m))) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  if (!await db.prepare('SELECT 1 FROM allowed_email WHERE email = ?1').bind(email).first()) {
    return c.json({ error: 'not_found' }, 404);
  }
  await db.batch([
    db.prepare('DELETE FROM allowed_email_menu WHERE email = ?1').bind(email),
    db.prepare(
      `INSERT INTO allowed_email_menu (email, menu) SELECT ?1, value FROM json_each(?2) WHERE true ON CONFLICT DO NOTHING`,
    ).bind(email, JSON.stringify(menus)),
  ]);
  return c.body(null, 204);
});

// Holds or releases this email's app updates. A new hold keeps the app at what is published now;
// holding again keeps the first hold's point.
access.put('/allowed-emails/:email/sync-hold', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  if (typeof body?.held !== 'boolean') return c.json({ error: 'invalid' }, 400);
  const { meta } = await c.env.DB.prepare(
    body.held
      ? `UPDATE allowed_email
         SET sync_hold_seq = coalesce(sync_hold_seq, (SELECT coalesce(max(seq), 0) FROM sync_release)),
             sync_hold_at = coalesce(sync_hold_at, datetime('now'))
         WHERE email = ?1`
      : 'UPDATE allowed_email SET sync_hold_seq = NULL, sync_hold_at = NULL WHERE email = ?1',
  ).bind(email).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

// Makes a new offline sign-in code for this email ({ action: 'new' }, returns { code }) or removes it
// ({ action: 'clear' }). Phones learn of the change on their next sync. Admins open the app with Google only.
access.put('/allowed-emails/:email/offline-code', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  if (body?.action !== 'new' && body?.action !== 'clear') return c.json({ error: 'invalid' }, 400);
  const madeAdmin = await c.env.DB.prepare('SELECT 1 FROM allowed_email WHERE email = ?1 AND is_admin = 1').bind(email).first();
  if (adminEmails(c.env).includes(email) || madeAdmin) return c.json({ error: 'admin' }, 400);
  const code = body.action === 'new' ? newOfflineCode() : null;
  const salt = code && newOfflineSalt();
  const hash = code && salt && await offlineCodeHash(email, code, salt);
  const { meta } = await c.env.DB.prepare(
    'UPDATE allowed_email SET offline_code = ?2, offline_code_salt = ?3, offline_code_hash = ?4 WHERE email = ?1',
  ).bind(email, code, salt, hash).run();
  return meta.changes ? c.json({ code }) : c.json({ error: 'not_found' }, 404);
});

// Whether the app sends this email's exam results to the site, and for attempts started in which range.
// from and to are ISO times or null for an open end.
access.put('/allowed-emails/:email/upload', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const body = await c.req.json().catch(() => null);
  const from = body?.from == null ? null : d1Time(body.from);
  const to = body?.to == null ? null : d1Time(body.to);
  if (typeof body?.enabled !== 'boolean' || (body.from != null && !from) || (body.to != null && !to) || (from && to && from > to)) {
    return c.json({ error: 'invalid' }, 400);
  }
  const { meta } = await c.env.DB.prepare(
    'UPDATE allowed_email SET upload_enabled = ?2, upload_from = ?3, upload_to = ?4 WHERE email = ?1',
  ).bind(email, body.enabled ? 1 : 0, from, to).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

// Results that one user's app sent to the site (POST /api/results/upload), newest first.
// from and to (ISO) filter by when they arrived.
const UPLOADS_PAGE_SIZE = 50;

access.get('/uploads', async (c) => {
  const query = c.req.query();
  const email = (query.email ?? '').trim().toLowerCase();
  const from = query.from ? d1Time(query.from) : null;
  const to = query.to ? d1Time(query.to) : null;
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  if (!email || (query.from && !from) || (query.to && !to)) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const where = `FROM device_upload AS d
    JOIN app_user AS u ON u.id = d.user_id AND lower(u.email) = ?1
    JOIN exam_attempt_result AS r ON r.attempt_id = d.cloud_id
    WHERE d.kind = 'attempt' AND (?2 IS NULL OR d.uploaded_at >= ?2) AND (?3 IS NULL OR d.uploaded_at <= ?3)`;
  const [rows, count] = await db.batch<any>([
    db.prepare(
      `SELECT r.attempt_id, r.exam_id, r.exam_title, r.status, r.started_at, r.question_count, r.correct_count,
              r.wrong_count, r.skipped_count, r.full_marks, r.score, r.exam_type, r.knew_count, d.uploaded_at, d.device_id
       ${where} ORDER BY d.uploaded_at DESC, r.attempt_id DESC LIMIT ?4 OFFSET ?5`,
    ).bind(email, from, to, UPLOADS_PAGE_SIZE, (page - 1) * UPLOADS_PAGE_SIZE),
    db.prepare(`SELECT count(*) AS n ${where}`).bind(email, from, to),
  ]);
  const body: UploadedPage = {
    items: rows.results.map((r) => ({
      attemptId: r.attempt_id,
      examId: r.exam_id,
      examTitle: r.exam_title,
      status: r.status,
      startedAt: isoTime(r.started_at),
      uploadedAt: isoTime(r.uploaded_at),
      questionCount: r.question_count,
      correctCount: r.correct_count,
      wrongCount: r.wrong_count,
      skippedCount: r.skipped_count,
      fullMarks: r.full_marks,
      score: r.score,
      examType: r.exam_type,
      knewCount: r.knew_count,
      // Enough of the install id to tell phones apart.
      device: r.device_id.slice(0, 8),
    })),
    total: count.results[0].n,
    page,
    pageSize: UPLOADS_PAGE_SIZE,
  };
  return c.json(body);
});

// Deletes results that came from the app, with their answers. An exam that came from the app is deleted too once
// none of its attempts are left. Attempts taken on the site are not touched. The phone keeps its copy and,
// having sent it once, does not send it again.
access.post('/uploads/delete', async (c) => {
  const body = await c.req.json().catch(() => null);
  const ids = body?.attemptIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    return c.json({ error: 'invalid' }, 400);
  }
  const db = c.env.DB;
  // Only attempts that came from the app, and the exams they belong to.
  const found = await db.prepare(
    `SELECT json_group_array(a.id) AS attempts, json_group_array(DISTINCT a.exam_id) AS exams
     FROM exam_attempt AS a JOIN device_upload AS d ON d.kind = 'attempt' AND d.cloud_id = a.id
     WHERE a.id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(ids)).first<{ attempts: string; exams: string }>();
  // Of those exams, the ones that came from the app and have no attempts left once these are gone.
  const emptyExams = `(SELECT d.cloud_id FROM device_upload AS d
                       WHERE d.kind = 'exam' AND d.cloud_id IN (SELECT value FROM json_each(?2))
                         AND NOT EXISTS (SELECT 1 FROM exam_attempt AS a WHERE a.exam_id = d.cloud_id))`;
  const attempts = '(SELECT value FROM json_each(?1))';
  const bind = (sql: string) => db.prepare(sql).bind(found!.attempts, found!.exams);
  const results = await db.batch([
    bind(`DELETE FROM attempt_question WHERE attempt_id IN ${attempts} AND ?2 = ?2`),
    bind(`DELETE FROM exam_attempt WHERE id IN ${attempts} AND ?2 = ?2`),
    bind(`DELETE FROM device_upload WHERE kind = 'attempt' AND cloud_id IN ${attempts} AND ?2 = ?2`),
    bind(`DELETE FROM exam_question WHERE exam_id IN ${emptyExams} AND ?1 = ?1`),
    bind(`DELETE FROM exam_subject_filter WHERE exam_id IN ${emptyExams} AND ?1 = ?1`),
    bind(`DELETE FROM exam_chapter_filter WHERE exam_id IN ${emptyExams} AND ?1 = ?1`),
    bind(`DELETE FROM exam_topic_filter WHERE exam_id IN ${emptyExams} AND ?1 = ?1`),
    bind(`DELETE FROM exam_source_filter WHERE exam_id IN ${emptyExams} AND ?1 = ?1`),
    // The exam goes before its mapping, which emptyExams needs to find it.
    bind(`DELETE FROM exam WHERE id IN ${emptyExams} AND ?1 = ?1`),
    bind(`DELETE FROM device_upload WHERE kind = 'exam' AND cloud_id IN (SELECT value FROM json_each(?2))
          AND cloud_id NOT IN (SELECT id FROM exam) AND ?1 = ?1`),
  ]);
  return c.json({ attempts: results[1].meta.changes, exams: results[8].meta.changes });
});

// Hard deletes. Unlike a user archiving their own exam, these remove every row, so the
// attempt or exam leaves no trace in history, reports or attempt limits. They cannot be undone.
const routeId = (value: string) => (/^\d+$/.test(value) ? Number(value) : null);

// One attempt: its answers (attempt_question cascades) and the attempt itself.
access.delete('/attempts/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [, deleted] = await db.batch([
    db.prepare('DELETE FROM attempt_question WHERE attempt_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_attempt WHERE id = ?1').bind(id),
  ]);
  return deleted.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});

// A whole exam: every attempt anyone made at it, its drawn questions and its filters.
access.delete('/exams/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const results = await db.batch([
    db.prepare('DELETE FROM attempt_question WHERE attempt_id IN (SELECT id FROM exam_attempt WHERE exam_id = ?1)').bind(id),
    db.prepare('DELETE FROM exam_attempt WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_question WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_subject_filter WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_chapter_filter WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_topic_filter WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam_source_filter WHERE exam_id = ?1').bind(id),
    db.prepare('DELETE FROM exam WHERE id = ?1').bind(id),
  ]);
  const exam = results[results.length - 1];
  return exam.meta.changes ? c.json({ attempts: results[1].meta.changes }) : c.json({ error: 'not_found' }, 404);
});
