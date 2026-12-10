import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { decode, verifyWithJwks } from 'hono/jwt';
import { type AppEnv, appToken, endSession, isSecure, mayEnter, startSession } from './session';

const STATE_COOKIE = 'oauth_state';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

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
  const claims = decode(id_token).payload as GoogleClaims;
  if (claims.aud !== c.env.GOOGLE_CLIENT_ID || !GOOGLE_ISSUERS.includes(claims.iss)) {
    return c.redirect('/?login=failed');
  }
  const signedIn = await signIn(c.env, claims);
  if ('error' in signedIn) return c.redirect('/?login=not_allowed');
  await startSession(c, signedIn.id);
  return c.redirect('/');
});

// Sign-in for the Android app. The app gets a Google ID token from the phone's Google sign-in,
// requested for this site's web client ID, and exchanges it here for a bearer token. This token
// did not come from Google's token endpoint directly, so its signature is checked against Google's keys.
auth.post('/google/token', async (c) => {
  const body = await c.req.json().catch(() => null);
  const idToken = typeof body?.idToken === 'string' ? body.idToken : '';
  if (!idToken) return c.json({ error: 'invalid' }, 400);
  let claims: GoogleClaims;
  try {
    claims = await verifyWithJwks(idToken, {
      jwks_uri: GOOGLE_JWKS,
      allowedAlgorithms: ['RS256'],
      verification: { aud: c.env.GOOGLE_CLIENT_ID, iss: /^(https:\/\/)?accounts\.google\.com$/ },
    }) as unknown as GoogleClaims;
  } catch {
    return c.json({ error: 'invalid_token' }, 401);
  }
  const signedIn = await signIn(c.env, claims);
  if ('error' in signedIn) return c.json({ error: signedIn.error }, 403);
  const { token, expiresAt } = await appToken(c.env, signedIn.id);
  return c.json({ token, expiresAt });
});

type GoogleClaims = { sub: string; aud: string; iss: string; email?: string; email_verified?: boolean; name?: string };

/** Creates or updates the user for a checked Google identity, if their email may sign in. */
async function signIn(env: Env, claims: GoogleClaims): Promise<{ id: number } | { error: 'not_allowed' }> {
  // Access and admin rights follow the email, so only keep one Google has verified.
  const email = claims.email_verified ? claims.email ?? null : null;
  if (!await mayEnter(env, email)) return { error: 'not_allowed' };
  const user = await env.DB.prepare(
    `INSERT INTO app_user (auth_provider, auth_subject, display_name, email)
     VALUES ('google', ?1, ?2, ?3)
     ON CONFLICT (auth_provider, auth_subject)
     DO UPDATE SET display_name = excluded.display_name, email = excluded.email
     RETURNING id`,
  )
    .bind(claims.sub, claims.name || email || 'User', email)
    .first<{ id: number }>();
  return { id: user!.id };
}

auth.post('/logout', (c) => {
  endSession(c);
  return c.body(null, 204);
});
