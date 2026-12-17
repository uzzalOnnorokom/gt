import { Hono } from 'hono';
import type { User } from '../shared/types';
import { access } from '../worker/access';
import { api } from '../worker/api';
import { bank } from '../worker/bank';
import { concepts } from '../worker/concepts';
import { hierarchy } from '../worker/hierarchy';
import type { AppEnv } from '../worker/session';
import { localD1 } from './d1';
import { openDatabase, wipe } from './db';
import type { LocalMessage, LocalResponse, LocalState } from '../shared/local';
import { offlineCodeHash } from '../shared/offlineCode';
import { applyPage, syncState } from './sync';
import { markUploaded, pendingUploads, waitingResults } from './uploads';

// The app's local server, in a Web Worker: the Worker's own routes over the phone's database.
// The page sends messages (see src/client/local.ts) instead of calling fetch for these paths.

let user: User | null = null;
const ready = openDatabase().then(({ db, persistent }) => ({ db, persistent, env: { DB: localD1(db) } as Env }));

// The signed-in user comes from the server; routes see them as if their session had been checked.
const app = new Hono<AppEnv>();
app.use('*', async (c, next) => {
  if (!user) return c.json({ error: 'unauthorized' }, 401);
  c.set('userId', user.id);
  c.set('isAdmin', user.isAdmin);
  // A user cached before menus existed has none until the next sign-in check.
  c.set('menus', user.menus ?? []);
  // The device has the whole bank but not who may see which class, so the server's answer decides.
  c.set('classIds', user.classIds);
  await next();
});
bank.route('/', hierarchy);
// Deleting attempts and exams: on the device these are the device's own (see isLocalPath).
app.route('/api/admin', access);
app.route('/api/bank', bank);
app.route('/api/concepts', concepts);
app.route('/api', api);
app.notFound((c) => c.json({ error: 'not_found' }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: 'server_error' }, 500);
});

async function handle(message: LocalMessage) {
  const { db, persistent, env } = await ready;
  switch (message.type) {
    case 'request': {
      const response = await app.fetch(
        new Request(`https://local${message.path}`, {
          method: message.method,
          headers: message.body === undefined ? undefined : { 'content-type': 'application/json' },
          body: message.body,
        }),
        env,
      );
      return { status: response.status, body: await response.text() } satisfies LocalResponse;
    }
    case 'signIn':
      user = message.user;
      // Exams and attempts here refer to the user by the server's id.
      db.exec({
        sql: `INSERT INTO app_user (id, auth_provider, auth_subject, display_name, email) VALUES (?1, 'server', ?1, ?2, ?3)
              ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name, email = excluded.email`,
        bind: [user.id, user.displayName, user.email],
      });
      return null;
    case 'sync':
      return applyPage(db, message.page);
    case 'syncState':
      return { ...syncState(db), persistent, waitingResults: waitingResults(db, user?.id ?? null) } satisfies LocalState;
    case 'pendingUploads':
      return user ? pendingUploads(db, user.id, message.rule, message.limit) : [];
    case 'wipe':
      wipe(db);
      user = null;
      return null;
    case 'uploaded':
      markUploaded(db, message.examId, message.attemptId, message.cloudExamId, message.cloudAttemptId);
      return null;
    case 'offlineLogins':
      db.transaction(() => {
        db.exec('DELETE FROM local_offline_login');
        for (const login of message.logins) {
          db.exec({
            sql: 'INSERT INTO local_offline_login (email, salt, hash, user_json) VALUES (?1, ?2, ?3, ?4)',
            bind: [login.email, login.salt, login.hash, JSON.stringify(login.user)],
          });
        }
      });
      return null;
    case 'offlineSignIn': {
      const rows = db.selectObjects('SELECT salt, hash, user_json FROM local_offline_login WHERE email = ?1', [message.email]);
      const row = rows[0] as { salt: string; hash: string; user_json: string } | undefined;
      if (!row || !/^\d{6}$/.test(message.code)) return null;
      return (await offlineCodeHash(message.email, message.code, row.salt)) === row.hash ? JSON.parse(row.user_json) as User : null;
    }
  }
}

// This runs in a dedicated Web Worker; the Workers types loaded for the routes describe another global scope.
const scope = self as unknown as {
  onmessage: (event: { data: { id: number; message: LocalMessage } }) => void;
  postMessage: (message: unknown) => void;
};

scope.onmessage = async ({ data: { id, message } }) => {
  try {
    scope.postMessage({ id, result: await handle(message) });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
