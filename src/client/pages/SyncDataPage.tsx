import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LocalState } from '../../shared/local';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { localMode, localState, syncLocal } from '../local';
import { useI18n } from '../i18n';

// The admin's Sync page. Publishing lets students' apps download the bank's changes so far
// (GET /api/sync/changes stops at the latest publish for them). In the app, the page also brings
// this device's bank up to date; admins' devices get unpublished changes too, to check them first.

type DeviceSync = { running: boolean; state: LocalState | null; error: string | null };

let device: DeviceSync = { running: false, state: null, error: null };
const listeners = new Set<() => void>();

function update(change: Partial<DeviceSync>) {
  device = { ...device, ...change };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Downloads the changes this user may have. Students' apps call it on opening; admins start it here. */
export function startSync() {
  if (device.running) return;
  update({ running: true, error: null });
  syncLocal(api.sync.changes, (state) => update({ state })).then(
    (state) => update({ running: false, state }),
    (error) => {
      console.error('Sync failed', error);
      // fetch rejects with a TypeError when the server cannot be reached.
      update({ running: false, error: error instanceof ApiError ? error.code : error instanceof TypeError ? 'offline' : 'failed' });
    },
  );
}

export function SyncDataPage() {
  const { t } = useI18n();
  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navSync')}</h1>
          <p className="muted small">{t('syncHint')}</p>
        </div>
      </div>
      <PublishCard />
      {localMode && <DeviceCard />}
    </section>
  );
}

function PublishCard() {
  const { t, date } = useI18n();
  const { data: status, error, reload, setData } = useLoad(api.sync.status);
  const [publishing, setPublishing] = useState(false);
  const [failed, setFailed] = useState(false);
  if (error) return <LoadError onRetry={reload} />;
  if (!status) return <Loading />;

  const publish = async () => {
    setPublishing(true);
    setFailed(false);
    try {
      setData(await api.sync.publish());
    } catch {
      setFailed(true);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="card sync-card">
      <div className="sync-card-head">
        <h2>{t('syncPublishTitle')}</h2>
        <button type="button" className="btn primary" disabled={publishing || status.pending === 0} onClick={publish}>
          {publishing ? t('syncPublishing') : t('syncPublish')}
        </button>
      </div>
      <p><strong>{status.pending ? t('syncPendingN', { n: status.pending }) : t('syncNothingPending')}</strong></p>
      <p className="muted small">
        {status.publishedAt
          ? t('syncPublishedAt', { at: date(status.publishedAt), by: status.publishedBy ?? '—' })
          : t('syncPublishHint')}
      </p>
      {failed && <div className="notice error"><span>{t('genericError')}</span></div>}
    </div>
  );
}

function DeviceCard() {
  const { t, date } = useI18n();
  const { running, state, error } = useSyncExternalStore(subscribe, () => device);

  useEffect(() => {
    if (!state) localState().then((s) => update({ state: s }), () => {});
  }, [state]);

  return (
    <div className="card sync-card">
      <div className="sync-card-head">
        <h2>{t('syncDeviceTitle')}</h2>
        <button type="button" className="btn" disabled={running} onClick={startSync}>
          {running ? t('syncRunning') : t('syncNow')}
        </button>
      </div>
      {error && <div className="notice error"><span>{error === 'offline' ? t('syncOffline') : t('genericError')}</span></div>}
      {state && !state.persistent && <div className="notice error"><span>{t('syncNotKept')}</span></div>}
      {state && (
        <>
          <p><strong>{t('syncQuestionsN', { n: state.questions })}</strong></p>
          <p className="muted small">
            {state.syncedAt ? t('syncLastAt', { at: date(state.syncedAt) }) : t('syncNever')}
            {' · '}
            {t('syncChangeN', { n: state.seq })}
          </p>
        </>
      )}
    </div>
  );
}
