import type { OfflineLogin, ResultUpload, SyncPage, UploadRule, User } from './types';

// Messages between the page (src/client/local.ts) and the local server's Web Worker (src/local/worker.ts).

export type LocalMessage =
  | { type: 'request'; method: string; path: string; body?: string }
  | { type: 'signIn'; user: User }
  | { type: 'sync'; page: SyncPage }
  | { type: 'syncState' }
  // Empties the device's database; sent when the site says this user may no longer sign in.
  | { type: 'wipe' }
  // Finished attempts of the signed-in user that the rule allows and the site does not have yet.
  | { type: 'pendingUploads'; rule: UploadRule; limit: number }
  // cloudAttemptId 0 marks an attempt the site rejected, so the app stops sending it.
  | { type: 'uploaded'; examId: number; attemptId: number; cloudExamId: number | null; cloudAttemptId: number }
  // Replaces who may open the app offline; then checks an email and code against them (the user, or null).
  | { type: 'offlineLogins'; logins: OfflineLogin[] }
  | { type: 'offlineSignIn'; email: string; code: string };

export type LocalResponse = { status: number; body: string };

// restart: the phone's classes changed and the feed is to be read again from the start (src/local/sync.ts).
export type SyncState = { seq: number; syncedAt: string | null; questions: number; restart?: boolean };

// waitingResults: this user's finished attempts the site does not have yet, whatever the upload rule.
export type LocalState = SyncState & { persistent: boolean; waitingResults: number };

export type PendingUploads = ResultUpload[];
