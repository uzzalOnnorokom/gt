import type { LocalMessage, LocalResponse, LocalState, PendingUploads, SyncState } from '../shared/local';
import type { ResultUpload, SyncPage, UploadResult, UploadRule, User } from '../shared/types';

// Local mode keeps the question bank on the device and answers exams, attempts, reports and bank
// reading from it, through the Worker's own routes running in a Web Worker (src/local).
// The Android app always runs this way; a browser tries it when localStorage has 'examghor.local' = '1'.
const FLAG = 'examghor.local';

export const localMode = (() => {
  try {
    const capacitor = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return capacitor?.isNativePlatform?.() === true || localStorage.getItem(FLAG) === '1';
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
    else localStorage.removeItem(USER_KEY);
  } catch {
    // Without storage the app still works while it is open.
  }
  if (user) await call<null>({ type: 'signIn', user });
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
    state = { ...state, ...(await call<SyncState>({ type: 'sync', page })) };
    onPage?.(state);
    if (!page.more) return state;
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
