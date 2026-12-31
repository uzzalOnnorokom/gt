import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { access } from './access';
import { api } from './api';
import { auth } from './auth';
import { bank } from './bank';
import { conceptAdmin, concepts } from './concepts';
import { drafts } from './drafts';
import { hierarchy } from './hierarchy';
import { imports } from './imports';
import { mediaAdmin, mediaPublic } from './media';
import { passageAdmin, passages } from './passages';
import { results } from './results';
import type { AppEnv } from './session';
import { sync } from './sync';

// Static assets, including the React app, are served before the Worker runs;
// only /api/* and /auth/* reach it (see run_worker_first in wrangler.jsonc).
const app = new Hono<AppEnv>();

// The Android app's WebView runs at https://localhost (the desktop app at examghor-app://app) and signs requests with a bearer token,
// so it needs CORS. No cookies are sent cross-origin, and other sites get no CORS headers.
const appCors = cors({
  origin: ['https://localhost', 'capacitor://localhost', 'examghor-app://app'],
  allowHeaders: ['Authorization', 'Content-Type'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
  maxAge: 86400,
});
app.use('/api/*', appCors);
app.use('/auth/google/token', appCors);

app.route('/auth', auth);
app.route('/api/admin', access);
bank.route('/imports', imports);
bank.route('/drafts', drafts);
bank.route('/concepts', conceptAdmin);
bank.route('/media', mediaAdmin);
bank.route('/passages', passageAdmin);
bank.route('/', hierarchy);
app.route('/api/bank', bank);
app.route('/api/sync', sync);
// Before /api, whose middleware asks for a signed-in user: pictures are shown to anyone with the key.
app.route('/api/media', mediaPublic);
app.route('/api/results', results);
app.route('/api/concepts', concepts);
app.route('/api/passages', passages);
app.route('/api', api);

app.notFound((c) => c.json({ error: 'not_found' }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'server_error' }, 500);
});

export default app;
