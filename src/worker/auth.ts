import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { decode } from 'hono/jwt';
import { type AppEnv, endSession, isSecure, mayEnter, startSession } from './session';

const STATE_COOKIE = 'oauth_state';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const callbackUrl = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/auth/google/callback`;

export const auth = new Hono<AppEnv>();

auth.get('/google/login', async (c) => {
  const state = crypto.randomUUID();
  await setSignedCookie(c, STATE_COOKIE, state, c.env.SESSION_SECRET, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: 'Lax',
    path: '/auth',
    maxAge: 600,
  });
  const params = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl(c),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

auth.get('/google/callback', async (c) => {
  const { code, state } = c.req.query();
  const expected = await getSignedCookie(c, c.env.SESSION_SECRET, STATE_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: '/auth', secure: isSecure(c) });
  if (!code || !state || state !== expected) return c.redirect('/?login=failed');

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(c),
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) {
    console.error('Google token exchange failed', response.status, await response.text());
    return c.redirect('/?login=failed');
  }

  // The ID token came straight from Google's token endpoint over TLS, so its signature
  // does not need to be checked again; the audience and issuer still do.
  const { id_token } = await response.json<{ id_token: string }>();
  const claims = decode(id_token).payload as {
    sub: string;
    aud: string;
    iss: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  // Access and admin rights follow the email, so only keep one Google has verified.
  const email = claims.email_verified ? claims.email ?? null : null;
  if (claims.aud !== c.env.GOOGLE_CLIENT_ID || !GOOGLE_ISSUERS.includes(claims.iss)) {
    return c.redirect('/?login=failed');
  }
  if (!await mayEnter(c.env, email)) return c.redirect('/?login=not_allowed');

  const user = await c.env.DB.prepare(
    `INSERT INTO app_user (auth_provider, auth_subject, display_name, email)
     VALUES ('google', ?1, ?2, ?3)
     ON CONFLICT (auth_provider, auth_subject)
     DO UPDATE SET display_name = excluded.display_name, email = excluded.email
     RETURNING id`,
  )
    .bind(claims.sub, claims.name || email || 'User', email)
    .first<{ id: number }>();

  await startSession(c, user!.id);
  return c.redirect('/');
});

auth.post('/logout', (c) => {
  endSession(c);
  return c.body(null, 204);
});
