import type { LocalMessage, LocalResponse, LocalState, PendingUploads, SyncState } from '../shared/local';
import type { OfflineLogin, ResultUpload, SyncPage, UploadRule, UploadResult, User } from '../shared/types';

// Local mode keeps the question bank on the device and answers exams, attempts, reports and bank
// reading from it, through the Worker's own routes running in a Web Worker (src/local).
// The Android app, the desktop app (src/client/desktop.tsx) and the installed web app (src/client/pwa.ts) always
// run this way; a browser tab tries it
// when localStorage has 'examghor.local' = '1'.
const FLAG = 'examghor.local';

export const localMode = (() => {
  try {
    const capacitor = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    const installed = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches;
    const desktopApp = 'examghorDesktop' in window;
    return capacitor?.isNativePlatform?.() === true || desktopApp || installed || localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
})();

// Changing the bank, imports, who may sign in and the change feed always go to the server, and so does
// /api/me, which says who is signed in. Exams and attempts live on the device, so deleting them stays here.
export const isLocalPath = (method: string, path: string) =>
  localMode
  && path.startsWith('/api/')
  && path !== '/api/me'
  && (!path.startsWith('/api/admin/') || /^\/api\/admin\/(attempts|exams)\//.test(path))
  && !path.startsWith('/api/sync/')
  && !path.startsWith('/api/results/')
  && !path.startsWith('/api/bank/imports')
  // English passages live on the website only for now.
  && !path.startsWith('/api/passages')
  && !path.startsWith('/api/bank/passages')
  && (!path.startsWith('/api/bank/') || method === 'GET');

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void }>();

function call<T>(message: LocalMessage): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL('../local/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const waiting = pending.get(data.id);
      pending.delete(data.id);
      if (data.error !== undefined) waiting?.reject(new Error(data.error));
      else waiting?.resolve(data.result);
    };
  }
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, message });
  });
}

export async function localFetch(method: string, path: string, body?: unknown) {
  const response = await call<LocalResponse>({
    type: 'request', method, path, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return new Response(response.status === 204 ? null : response.body, {
    status: response.status,
    headers: { 'content-type': 'application/json' },
  });
}

// The last user the server confirmed, so the app opens offline as them.
const USER_KEY = 'examghor.user';

export function cachedUser(): User | null {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export async function rememberUser(user: User | null) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else {
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem(OFFLINE_KEY);
    }
  } catch {
    // Without storage the app still works while it is open.
  }
  if (user) await call<null>({ type: 'signIn', user });
}

// Set while someone uses the app with their offline code instead of a Google sign-in. The app then has no
// session with the site, so it neither asks the site who is signed in nor syncs nor sends results.
const OFFLINE_KEY = 'examghor.offline';
let offlineInMemory = false;

export function offlineSession() {
  try {
    return localStorage.getItem(OFFLINE_KEY) === '1';
  } catch {
    return offlineInMemory;
  }
}

/** Keeps who may open the app offline, as the site sent them with a sync. */
export const saveOfflineLogins = (logins: OfflineLogin[]) => call<null>({ type: 'offlineLogins', logins });

/** Opens the app as the user whose email and code these are. Returns false when they do not match. */
export async function offlineSignIn(email: string, code: string) {
  const user = await call<User | null>({ type: 'offlineSignIn', email: email.trim().toLowerCase(), code: code.trim() });
  if (!user) return false;
  await rememberUser(user);
  offlineInMemory = true;
  try {
    localStorage.setItem(OFFLINE_KEY, '1');
  } catch {
    // The flag in memory lasts while the app is open.
  }
  return true;
}

export const localState = () => call<LocalState>({ type: 'syncState' });

/** Removes everything the device holds: its database and the remembered user. */
export async function wipeLocal() {
  await rememberUser(null);
  await call<null>({ type: 'wipe' });
}

/** Pulls the change feed page by page until the device is up to date, reporting each page. */
export async function syncLocal(fetchPage: (after: number) => Promise<SyncPage>, onPage?: (state: LocalState) => void) {
  let state = await localState();
  for (;;) {
    const page = await fetchPage(state.seq);
    const applied = await call<SyncState>({ type: 'sync', page });
    state = { ...state, ...applied, restart: undefined };
    onPage?.(state);
    // The user's classes changed: the feed is read again from the start (state.seq is back at 0).
    if (!page.more && !applied.restart) return state;
  }
}

/**
 * Sends this user's finished attempts that the rule allows and the site does not have yet, a few at a time.
 * Returns how many were stored. Stops at the first network or server error and tries again next time.
 */
export async function uploadLocal(rule: UploadRule, send: (upload: ResultUpload) => Promise<UploadResult>) {
  let stored = 0;
  for (;;) {
    const batch = await call<PendingUploads>({ type: 'pendingUploads', rule, limit: 10 });
    for (const upload of batch) {
      const result = await send(upload);
      const rejected = 'rejected' in result;
      if (rejected) console.warn('The site rejected a result', upload.attempt.localId, result.rejected);
      await call<null>({
        type: 'uploaded',
        examId: upload.exam.localId,
        attemptId: upload.attempt.localId,
        cloudExamId: rejected ? null : result.examId,
        cloudAttemptId: rejected ? 0 : result.attemptId,
      });
      if (!rejected) stored++;
    }
    if (batch.length < 10) return stored;
  }
}
