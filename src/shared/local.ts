import type { SyncPage, User } from './types';

// Messages between the page (src/client/local.ts) and the local server's Web Worker (src/local/worker.ts).

export type LocalMessage =
  | { type: 'request'; method: string; path: string; body?: string }
  | { type: 'signIn'; user: User }
  | { type: 'sync'; page: SyncPage }
  | { type: 'syncState' };

export type LocalResponse = { status: number; body: string };

export type SyncState = { seq: number; syncedAt: string | null; questions: number };

export type LocalState = SyncState & { persistent: boolean };
