import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LocalState } from '../../shared/local';
import type { SyncStatus, UploadRule } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { PageSizeBox, Pagination, usePagedList } from '../components';
import { localMode, localState, saveOfflineLogins, syncLocal, uploadLocal } from '../local';
import { useI18n } from '../i18n';

// The admin's Sync page. Publishing lets students' apps download the bank's changes so far, or those made by a
// chosen time (GET /api/sync/changes stops at the latest publish for them). In the app, the page also brings
// this device's bank up to date (admins' devices get unpublished changes too, to check them first) and sends
// this device's finished results to the site. Updates can also be held for single users (HoldCard).

type DeviceSync = {
  running: boolean;
  state: LocalState | null;
  error: string | null;
  uploading: boolean;
  uploadError: string | null;
};

let device: DeviceSync = { running: false, state: null, error: null, uploading: false, uploadError: null };
const listeners = new Set<() => void>();
// Which results the signed-in user's app sends to the site (from /api/me), or null for none.
let uploadRule: UploadRule | null = null;

function update(change: Partial<DeviceSync>) {
  device = { ...device, ...change };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// fetch rejects with a TypeError when the server cannot be reached.
const errorCode = (error: unknown) =>
  (error instanceof ApiError ? error.code : error instanceof TypeError ? 'offline' : 'failed');

/** Downloads the changes this user may have. Students' apps call it on opening; admins start it here. */
export function startSync() {
  if (device.running) return;
  update({ running: true, error: null });
  syncLocal(api.sync.changes, (state) => update({ state }))
    // Who may open the app offline comes with each sync, so a new or removed code reaches every phone.
    .then(async (state) => {
      await saveOfflineLogins(await api.sync.offlineLogins());
      return state;
    })
    .then(
      (state) => update({ running: false, state }),
      (error) => {
        console.error('Sync failed', error);
        update({ running: false, error: errorCode(error) });
      },
    );
}

export function setUploadRule(rule: UploadRule | null) {
  uploadRule = rule;
}

/** Sends the finished results the rule allows. The app calls it on opening and after each submitted attempt. */
export function startUpload() {
  if (!localMode || !uploadRule || device.uploading) return;
  update({ uploading: true, uploadError: null });
  uploadLocal(uploadRule, api.results.upload)
    .then(() => localState())
    .then(
      (state) => update({ uploading: false, state }),
      (error) => {
        console.error('Result upload failed', error);
        update({ uploading: false, uploadError: errorCode(error) });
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
      <HoldCard />
      {localMode && <DeviceCard />}
    </section>
  );
}

// A datetime-local input's value ("2026-12-12T10:30") in the viewer's time zone, as ISO, or undefined.
const isoFromInput = (value: string) => (value ? new Date(value).toISOString() : undefined);

function PublishCard() {
  const { t, date } = useI18n();
  const { data: status, error, reload, setData } = useLoad(api.sync.status);
  const [until, setUntil] = useState('');
  const [preview, setPreview] = useState<SyncStatus | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [failed, setFailed] = useState(false);

  // How many waiting changes were made by the chosen time.
  useEffect(() => {
    setPreview(null);
    const iso = isoFromInput(until);
    if (!iso) return;
    let current = true;
    api.sync.status(iso).then((s) => current && setPreview(s), () => {});
    return () => {
      current = false;
    };
  }, [until, status?.publishedSeq]);

  if (error) return <LoadError onRetry={reload} />;
  if (!status) return <Loading />;

  const limited = until !== '';
  const willPublish = limited ? preview?.pendingUntil ?? null : status.pending;

  const publish = async () => {
    setPublishing(true);
    setFailed(false);
    try {
      setData(await api.sync.publish(isoFromInput(until)));
      setUntil('');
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
        <button type="button" className="btn primary" disabled={publishing || !willPublish} onClick={publish}>
          {publishing ? t('syncPublishing') : limited ? t('syncPublishUntil') : t('syncPublish')}
        </button>
      </div>
      <p><strong>{status.pending ? t('syncPendingN', { n: status.pending }) : t('syncNothingPending')}</strong></p>
      {status.oldestPendingAt && status.newestPendingAt && (
        <p className="muted small">
          {t('syncPendingRange', { from: date(status.oldestPendingAt), to: date(status.newestPendingAt) })}
        </p>
      )}
      {status.pending > 0 && (
        <div className="sync-until">
          <label className="field">
            <span>{t('syncUntilLabel')}</span>
            <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
          </label>
          {limited && (
            <p className="small">
              {preview === null ? '…' : t('syncUntilCount', { n: preview.pendingUntil ?? 0, rest: status.pending - (preview.pendingUntil ?? 0) })}
              {' '}
              <button type="button" className="btn ghost small" onClick={() => setUntil('')}>{t('syncUntilClear')}</button>
            </p>
          )}
          <p className="muted small">{t('syncUntilHint')}</p>
        </div>
      )}
      <p className="muted small">
        {status.publishedAt
          ? t('syncPublishedAt', { at: date(status.publishedAt), by: status.publishedBy ?? '—' })
          : t('syncPublishHint')}
      </p>
      {failed && <div className="notice error"><span>{t('genericError')}</span></div>}
    </div>
  );
}

/**
 * Users whose apps get no bank updates: a held app stays at what was published when the hold began, through later
 * publishes, and catches up when the hold is cleared. Admins' apps are never held, so they are not listed.
 */
function HoldCard() {
  const { t, date } = useI18n();
  const { data: emails, error, reload } = useLoad(api.admin.allowedEmails);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const q = search.trim().toLowerCase();
  const users = (emails ?? []).filter((e) => !e.isAdmin)
    .filter((e) => !q || e.email.includes(q) || (e.userName ?? '').toLowerCase().includes(q))
    // Held users first, so they are easy to find again.
    .sort((a, b) => Number(Boolean(b.syncHeldSince)) - Number(Boolean(a.syncHeldSince)) || a.email.localeCompare(b.email));
  const paged = usePagedList(users, q);
  if (error) return <LoadError onRetry={reload} />;
  if (!emails) return <Loading />;
  const held = users.filter((e) => e.syncHeldSince).length;

  const toggle = async (email: string, hold: boolean) => {
    setBusy(email);
    setFailed(false);
    try {
      await api.admin.setSyncHold(email, hold);
      reload();
    } catch {
      setFailed(true);
    }
    setBusy(null);
  };

  return (
    <div className="card sync-card">
      <div className="sync-card-head">
        <h2>{t('syncHoldTitle')}</h2>
        <span className="muted small">{t('syncHeldN', { n: held })}</span>
      </div>
      <p className="muted small">{t('syncHoldHint')}</p>
      <div className="toolbar">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <PageSizeBox value={paged.pageSize} onChange={paged.setPageSize} />
      </div>
      {users.length === 0 ? <p className="muted">{t('noAllowed')}</p> : (
        <ul className="hold-list">
          {paged.pageItems.map((e) => (
            <li key={e.email}>
              <label className="check">
                <input type="checkbox" checked={Boolean(e.syncHeldSince)} disabled={busy === e.email}
                  onChange={(ev) => toggle(e.email, ev.target.checked)} />
                <span>
                  {e.email}
                  {e.userName && <span className="muted small"> · {e.userName}</span>}
                </span>
              </label>
              {e.syncHeldSince && <span className="badge expired">{t('syncHeldSince', { at: date(e.syncHeldSince) })}</span>}
            </li>
          ))}
        </ul>
      )}
      <Pagination page={paged.page} pageSize={paged.pageSize} total={users.length} onPage={paged.setPage} />
      {failed && <div className="notice error"><span>{t('genericError')}</span></div>}
    </div>
  );
}

function DeviceCard() {
  const { t, date } = useI18n();
  const { running, state, error, uploading, uploadError } = useSyncExternalStore(subscribe, () => device);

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
          <div className="sync-card-head">
            <p className="small">
              {state.waitingResults ? t('syncResultsWaitingN', { n: state.waitingResults }) : t('syncResultsAllSent')}
            </p>
            {state.waitingResults > 0 && uploadRule && (
              <button type="button" className="btn small" disabled={uploading} onClick={startUpload}>
                {uploading ? t('syncResultsSending') : t('syncResultsSend')}
              </button>
            )}
          </div>
          {!uploadRule && state.waitingResults > 0 && <p className="muted small">{t('syncResultsNotAllowed')}</p>}
          {uploadError && <div className="notice error"><span>{uploadError === 'offline' ? t('syncOffline') : t('genericError')}</span></div>}
        </>
      )}
    </div>
  );
}
