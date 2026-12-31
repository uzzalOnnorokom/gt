import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { decode, verifyWithJwks } from 'hono/jwt';
import { type AppEnv, appToken, endSession, isSecure, mayEnter, startSession } from './session';

const STATE_COOKIE = 'oauth_state';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';

const callbackUrl = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/auth/google/callback`;

export const auth = new Hono<AppEnv>();

// The desktop app's challenge: the base64url SHA-256 of the secret it keeps (migration 0022).
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const base64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

auth.get('/google/login', async (c) => {
  // From the desktop app (?desktop=<challenge>): the challenge rides along in the state cookie.
  const desktop = c.req.query('desktop') ?? '';
  const state = crypto.randomUUID();
  await setSignedCookie(c, STATE_COOKIE, CHALLENGE.test(desktop) ? `${state}|${desktop}` : state, c.env.SESSION_SECRET, {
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
  const [expected, challenge] = ((await getSignedCookie(c, c.env.SESSION_SECRET, STATE_COOKIE)) || '').split('|');
  deleteCookie(c, STATE_COOKIE, { path: '/auth', secure: isSecure(c) });
  // A sign-in for the desktop app ends by handing the browser back to the app.
  const failed = (reason: string) => (challenge ? toDesktop(c, `error=${reason}`) : c.redirect(`/?login=${reason}`));
  if (!code || !state || state !== expected) return failed('failed');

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
    return failed('failed');
  }

  // The ID token came straight from Google's token endpoint over TLS, so its signature
  // does not need to be checked again; the audience and issuer still do.
  const { id_token } = await response.json<{ id_token: string }>();
  const claims = decode(id_token).payload as GoogleClaims;
  if (claims.aud !== c.env.GOOGLE_CLIENT_ID || !GOOGLE_ISSUERS.includes(claims.iss)) {
    return failed('failed');
  }
  const signedIn = await signIn(c.env, claims);
  if ('error' in signedIn) return failed('not_allowed');
  if (challenge) {
    const random = crypto.getRandomValues(new Uint8Array(32));
    const oneTime = [...random].map((b) => b.toString(16).padStart(2, '0')).join('');
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM desktop_sign_in WHERE created_at < datetime('now', '-10 minutes')`),
      c.env.DB.prepare('INSERT INTO desktop_sign_in (code, challenge, user_id) VALUES (?1, ?2, ?3)').bind(oneTime, challenge, signedIn.id),
    ]);
    return toDesktop(c, `code=${oneTime}`);
  }
  await startSession(c, signedIn.id);
  return c.redirect('/');
});

/** A page that opens the desktop app with the sign-in's outcome; the browser asks before it opens the app. */
function toDesktop(c: Context<AppEnv>, query: string) {
  const link = `examghor://signed-in?${query}`;
  return c.html(`<!doctype html><html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>পরীক্ষাঘর</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#1f2937;text-align:center}
a{display:inline-block;margin-top:1rem;padding:.7rem 1.2rem;border-radius:10px;background:#0f766e;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div><h2>${query.startsWith('code=') ? 'সাইন ইন হয়েছে' : 'সাইন ইন হয়নি'}</h2><p>পরীক্ষাঘর app-এ ফিরে যাও। এই tab বন্ধ করতে পারো।</p>
<a href="${link}">পরীক্ষাঘর খোলো</a></div><script>location.href = ${JSON.stringify(link)};</script></body></html>`);
}

// The desktop app trades the one-time code and its secret (whose SHA-256 is the challenge) for a bearer token.
auth.post('/desktop/token', async (c) => {
  const body = await c.req.json().catch(() => null);
  const code = typeof body?.code === 'string' ? body.code : '';
  const verifier = typeof body?.verifier === 'string' ? body.verifier : '';
  if (!/^[0-9a-f]{64}$/.test(code) || verifier.length < 43 || verifier.length > 128) return c.json({ error: 'invalid' }, 400);
  const row = await c.env.DB.prepare(
    `DELETE FROM desktop_sign_in WHERE code = ?1 AND created_at >= datetime('now', '-5 minutes') RETURNING challenge, user_id`,
  ).bind(code).first<{ challenge: string; user_id: number }>();
  const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  if (!row || row.challenge !== challenge) return c.json({ error: 'invalid_code' }, 401);
  const { token, expiresAt } = await appToken(c.env, row.user_id);
  return c.json({ token, expiresAt });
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
