import { Hono } from 'hono';
import type { AllowedEmail } from '../shared/types';
import { type AppEnv, adminEmails, requireAdmin, requireUser } from './session';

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
            (SELECT u.display_name FROM app_user AS u WHERE lower(u.email) = e.email) AS user_name
     FROM (SELECT email, created_at, added_by_user_id FROM allowed_email
           UNION ALL SELECT value, NULL, NULL FROM json_each(?1)) AS e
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
