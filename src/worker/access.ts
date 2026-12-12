import { Hono } from 'hono';
import type { AllowedEmail } from '../shared/types';
import { type AppEnv, adminEmails, d1Time, isoTime, requireAdmin, requireUser } from './session';

// Admins manage who may sign in. Admins themselves come from ADMIN_EMAILS and are always allowed.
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
            e.upload_enabled, e.upload_from, e.upload_to
     FROM (SELECT email, created_at, added_by_user_id, upload_enabled, upload_from, upload_to FROM allowed_email
           UNION ALL SELECT value, NULL, NULL, 1, NULL, NULL FROM json_each(?1)) AS e
     LEFT JOIN app_user AS adder ON adder.id = e.added_by_user_id
     ORDER BY e.created_at IS NOT NULL, e.created_at DESC, e.email`,
  ).bind(JSON.stringify(admins)).all<any>();
  // An admin email that is also on the list shows once, as an admin.
  const seen = new Set<string>();
  const emails: AllowedEmail[] = [];
  for (const r of results) {
    if (seen.has(r.email)) continue;
    seen.add(r.email);
    emails.push({
      email: r.email,
      isAdmin: admins.includes(r.email),
      addedAt: r.created_at && toIso(r.created_at),
      addedBy: r.added_by,
      userName: r.user_name,
      classIds: JSON.parse(r.classes_json),
      upload: {
        enabled: r.upload_enabled === 1,
        from: r.upload_from && isoTime(r.upload_from),
        to: r.upload_to && isoTime(r.upload_to),
      },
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

access.delete('/allowed-emails/:email', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).trim().toLowerCase();
  const { meta } = await c.env.DB.prepare('DELETE FROM allowed_email WHERE email = ?1').bind(email).run();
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
