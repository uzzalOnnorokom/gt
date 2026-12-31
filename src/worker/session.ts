import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { BANK_MENUS, type BankMenu, type UploadRule } from '../shared/types';

// classIds is set only on the device, from the user the server confirmed (see src/local/worker.ts).
// menus: the question bank menus this user may use (every one for admins).
export type AppEnv = {
  Bindings: Env;
  Variables: { userId: number; isAdmin: boolean; menus: BankMenu[]; classIds?: number[] | null };
};

const SESSION_COOKIE = 'session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;

export const isSecure = (c: Context) => new URL(c.req.url).protocol === 'https:';

export async function startSession(c: Context<AppEnv>, userId: number) {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  await setSignedCookie(c, SESSION_COOKIE, `${userId}:${expires}`, c.env.SESSION_SECRET, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

export function endSession(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: isSecure(c) });
}

// The Android app cannot rely on cookies, so it signs in for a bearer token instead
// ("Authorization: Bearer <token>"). The token holds the same "userId:expires" value as the
// session cookie, signed with the same secret. It lasts longer, because the app may stay offline.
const APP_TOKEN_SECONDS = 90 * 24 * 60 * 60;

const hmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const toBase64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));

export async function appToken(env: Env, userId: number) {
  const expires = Math.floor(Date.now() / 1000) + APP_TOKEN_SECONDS;
  const value = `${userId}:${expires}`;
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), new TextEncoder().encode(value));
  return { token: `${value}.${toBase64Url(signature)}`, expiresAt: new Date(expires * 1000).toISOString() };
}

async function bearerValue(c: Context<AppEnv>): Promise<string | null> {
  const header = c.req.header('authorization') ?? '';
  const match = /^Bearer ([0-9]+:[0-9]+)\.([A-Za-z0-9_-]+)$/.exec(header);
  if (!match) return null;
  try {
    const valid = await crypto.subtle.verify(
      'HMAC', await hmacKey(c.env.SESSION_SECRET), fromBase64Url(match[2]), new TextEncoder().encode(match[1]),
    );
    return valid ? match[1] : null;
  } catch {
    return null;
  }
}

export async function sessionUserId(c: Context<AppEnv>): Promise<number | null> {
  const value = (await bearerValue(c)) ?? (await getSignedCookie(c, c.env.SESSION_SECRET, SESSION_COOKIE));
  if (!value) return null;
  const [userId, expires] = value.split(':').map(Number);
  if (!Number.isInteger(userId) || !(expires > Date.now() / 1000)) return null;
  return userId;
}

/** The main admins, from ADMIN_EMAILS; admins made on the Users page are allowed_email.is_admin (migration 0023). */
export const adminEmails = (env: Env) =>
  env.ADMIN_EMAILS.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export const isAdminEmail = (env: Env, email: string | null) =>
  email !== null && adminEmails(env).includes(email.toLowerCase());

/** Whether this verified email may sign in: an admin, or on the allowed_email list. */
export async function mayEnter(env: Env, email: string | null) {
  if (email === null) return false;
  if (isAdminEmail(env, email)) return true;
  return (await env.DB.prepare('SELECT 1 FROM allowed_email WHERE email = ?1').bind(email.toLowerCase()).first()) !== null;
}

/**
 * Checks the session and that the user may still enter, so removing an email
 * from the allowed list locks that user out on their next request.
 */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  // Routers nest (/api and /api/bank), so the check may already have run for this request.
  if (c.get('userId') !== undefined) return next();
  const userId = await sessionUserId(c);
  if (userId === null) return c.json({ error: 'unauthorized' }, 401);
  const user = await c.env.DB.prepare(
    `SELECT u.email, EXISTS (SELECT 1 FROM allowed_email AS a WHERE a.email = lower(u.email)) AS allowed,
            (SELECT json_group_array(m.menu) FROM allowed_email_menu AS m WHERE m.email = lower(u.email)) AS menus_json,
            EXISTS (SELECT 1 FROM allowed_email AS a WHERE a.email = lower(u.email) AND a.is_admin = 1) AS made_admin
     FROM app_user AS u WHERE u.id = ?1`,
  ).bind(userId).first<{ email: string | null; allowed: number; menus_json: string; made_admin: number }>();
  if (!user) return c.json({ error: 'unauthorized' }, 401);
  const isAdmin = isAdminEmail(c.env, user.email) || user.made_admin === 1;
  if (!isAdmin && !user.allowed) {
    endSession(c);
    return c.json({ error: 'not_allowed' }, 401);
  }
  c.set('userId', userId);
  c.set('isAdmin', isAdmin);
  c.set('menus', isAdmin ? [...BANK_MENUS] : JSON.parse(user.menus_json));
  await next();
};

/**
 * The classes this user may see, or null for all of them: admins, and users whose email has no classes
 * picked on the Users page. As JSON, ready to bind to `(?n IS NULL OR class_id IN (SELECT value FROM json_each(?n)))`.
 */
export async function classScope(c: Context<AppEnv>): Promise<string | null> {
  if (c.get('isAdmin')) return null;
  let ids = c.get('classIds');
  if (ids === undefined) {
    const { results } = await c.env.DB.prepare(
      `SELECT k.class_id FROM allowed_email_class AS k
       JOIN app_user AS u ON lower(u.email) = k.email WHERE u.id = ?1`,
    ).bind(c.get('userId')).all<{ class_id: number }>();
    ids = results.map((r) => r.class_id);
  }
  return ids?.length ? JSON.stringify(ids) : null;
}

/** An ISO or D1 time from the client as D1's UTC text ('YYYY-MM-DD HH:MM:SS', with milliseconds if asked), or null. */
export function d1Time(value: unknown, milliseconds = false): string | null {
  // D1's own text, as the app sends it, has no zone and is UTC; Date.parse would read it as local time.
  const text = typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z` : value;
  const time = typeof text === 'string' ? Date.parse(text) : Number.NaN;
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().replace('T', ' ').slice(0, milliseconds ? 23 : 19);
}

export const isoTime = (value: string) => `${value.replace(' ', 'T')}Z`;

/** Which of this user's app results upload: everything for admins, the Users page setting for others, or null for none. */
export async function uploadRule(c: Context<AppEnv>): Promise<UploadRule | null> {
  if (c.get('isAdmin')) return { from: null, to: null };
  const row = await c.env.DB.prepare(
    `SELECT a.upload_from, a.upload_to FROM allowed_email AS a
     JOIN app_user AS u ON lower(u.email) = a.email WHERE u.id = ?1 AND a.upload_enabled = 1`,
  ).bind(c.get('userId')).first<{ upload_from: string | null; upload_to: string | null }>();
  return row && {
    from: row.upload_from && isoTime(row.upload_from),
    to: row.upload_to && isoTime(row.upload_to),
  };
}

/** SQL that is true when `column` is a class the scope bound as `param` allows. */
export const inScope = (column: string, param: string) =>
  `(${param} IS NULL OR ${column} IN (SELECT value FROM json_each(${param})))`;

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('isAdmin')) return c.json({ error: 'forbidden' }, 403);
  await next();
};

/** Whether this user may use any of these question bank menus. */
export const hasMenu = (c: Context<AppEnv>, ...menus: BankMenu[]) => menus.some((m) => c.get('menus').includes(m));

/** Whether a user limited to some classes may work on this one. */
export async function mayUseClass(c: Context<AppEnv>, classId: number | null | undefined) {
  const scope = await classScope(c);
  return scope === null || (typeof classId === 'number' && (JSON.parse(scope) as number[]).includes(classId));
}
