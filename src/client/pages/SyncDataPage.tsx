import { useEffect, useSyncExternalStore } from 'react';
import type { LocalState } from '../../shared/local';
import { api, ApiError } from '../api';
import { localState, syncLocal } from '../local';
import { useI18n } from '../i18n';

// Bringing the device's question bank up to date from the server's change feed (local mode only).
// The app starts a sync each time it opens online; admins can also start one from this page.

type SyncStatus = { running: boolean; state: LocalState | null; error: string | null };

let status: SyncStatus = { running: false, state: null, error: null };
const listeners = new Set<() => void>();

function update(change: Partial<SyncStatus>) {
  status = { ...status, ...change };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function startSync() {
  if (status.running) return;
  update({ running: true, error: null });
  syncLocal(api.syncChanges, (state) => update({ state })).then(
    (state) => update({ running: false, state }),
    (error) => {
      console.error('Sync failed', error);
      // fetch rejects with a TypeError when the server cannot be reached.
      update({ running: false, error: error instanceof ApiError ? error.code : error instanceof TypeError ? 'offline' : 'failed' });
    },
  );
}

export function SyncDataPage() {
  const { t, date } = useI18n();
  const { running, state, error } = useSyncExternalStore(subscribe, () => status);

  useEffect(() => {
    if (!state) localState().then((s) => update({ state: s }), () => {});
  }, [state]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navSync')}</h1>
          <p className="muted small">{t('syncHint')}</p>
        </div>
        <button type="button" className="btn primary" disabled={running} onClick={startSync}>
          {running ? t('syncRunning') : t('syncNow')}
        </button>
      </div>
      {error && <div className="notice error"><span>{error === 'offline' ? t('syncOffline') : t('genericError')}</span></div>}
      {state && !state.persistent && <div className="notice error"><span>{t('syncNotKept')}</span></div>}
      {state && (
        <div className="card sync-card">
          <p><strong>{t('syncQuestionsN', { n: state.questions })}</strong></p>
          <p className="muted small">
            {state.syncedAt ? t('syncLastAt', { at: date(state.syncedAt) }) : t('syncNever')}
            {' · '}
            {t('syncChangeN', { n: state.seq })}
          </p>
        </div>
      )}
    </section>
  );
}
