import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';

export type AppEnv = { Bindings: Env; Variables: { userId: number } };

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

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const userId = await sessionUserId(c);
  if (userId === null) return c.json({ error: 'unauthorized' }, 401);
  c.set('userId', userId);
  await next();
};
