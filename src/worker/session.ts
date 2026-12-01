import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';

export type AppEnv = { Bindings: Env; Variables: { userId: number; isAdmin: boolean } };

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

export async function sessionUserId(c: Context<AppEnv>): Promise<number | null> {
  const value = await getSignedCookie(c, c.env.SESSION_SECRET, SESSION_COOKIE);
  if (!value) return null;
  const [userId, expires] = value.split(':').map(Number);
  if (!Number.isInteger(userId) || !(expires > Date.now() / 1000)) return null;
  return userId;
}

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
    `SELECT u.email, EXISTS (SELECT 1 FROM allowed_email AS a WHERE a.email = lower(u.email)) AS allowed
     FROM app_user AS u WHERE u.id = ?1`,
  ).bind(userId).first<{ email: string | null; allowed: number }>();
  if (!user) return c.json({ error: 'unauthorized' }, 401);
  const isAdmin = isAdminEmail(c.env, user.email);
  if (!isAdmin && !user.allowed) {
    endSession(c);
    return c.json({ error: 'not_allowed' }, 401);
  }
  c.set('userId', userId);
  c.set('isAdmin', isAdmin);
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('isAdmin')) return c.json({ error: 'forbidden' }, 403);
  await next();
};
