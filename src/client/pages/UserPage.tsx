import { useEffect, useState } from 'react';
import { type AllowedEmail, BANK_MENUS, type BankMenu, type ClassNode } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { Pagination } from '../components';
import { useConfirm } from '../confirm';
import { type TextKey, useI18n } from '../i18n';
import { localMode } from '../local';
import { href, navigate } from '../router';

// One allowed email's settings, and the results its app has sent to the site, which an admin may delete.

// Dates are whole days in the admin's time zone, from the start of the first day to the end of the last.
// Date inputs hold 'YYYY-MM-DD'; the server works in UTC.
export const dayStartIso = (day: string | null) => (day ? new Date(`${day}T00:00:00`).toISOString() : null);
export const dayEndIso = (day: string | null) => (day ? new Date(`${day}T23:59:59`).toISOString() : null);
export function dayFromIso(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const userHref = (email: string) => `#/admin/users/${encodeURIComponent(email)}`;

/** Each bank menu's name, as the sidebar shows it. */
export const MENU_LABELS: Record<BankMenu, TextKey> = {
  questions: 'navQuestions',
  classes: 'navClassList',
  subjects: 'navSubjectList',
  'subject-topics': 'subjectTopics',
  topics: 'navBankTopics',
  sources: 'navSources',
  add: 'navAddQuestions',
  concepts: 'navConcepts',
  passages: 'navPassages',
};

export function UserPage({ email, query }: { email: string; query: URLSearchParams }) {
  const { t } = useI18n();
  const { data: emails, error, reload } = useLoad(api.admin.allowedEmails);
  const { data: classes, error: classesError, reload: reloadClasses } = useLoad(api.bank.classes);

  if (error || classesError) return <LoadError onRetry={() => { reload(); reloadClasses(); }} />;
  if (!emails || !classes) return <Loading />;
  const entry = emails.find((e) => e.email === email);
  if (!entry) return <div className="empty"><p>{t('notFound')}</p></div>;

  return (
    <section className="user-page">
      <div className="page-head">
        <div>
          <a className="muted small" href="#/admin/users">← {t('navUsers')}</a>
          <h1>{entry.email} {entry.isAdmin && <span className="badge">admin</span>}</h1>
          <p className="muted small">{entry.userName ? t('signedInAs', { name: entry.userName }) : t('notSignedIn')}</p>
        </div>
      </div>
      <AdminCard entry={entry} onSaved={reload} />
      <SettingsCard key={`${entry.email}-settings`} entry={entry} classes={classes} onSaved={reload} />
      {!entry.isAdmin && <OfflineCodeCard entry={entry} onSaved={reload} />}
      <UploadsCard email={email} query={query} />
    </section>
  );
}

/** Making this email an admin, or taking that back. The main admins (ADMIN_EMAILS) stay admins. */
function AdminCard({ entry, onSaved }: { entry: AllowedEmail; onSaved: () => void }) {
  const { t } = useI18n();
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (admin: boolean) => {
    if (!await ask({ message: t(admin ? 'makeAdminConfirm' : 'removeAdminConfirm', { v: entry.email }), tone: admin ? undefined : 'danger' })) return;
    setBusy(true);
    setError(null);
    try {
      await api.admin.setEmailAdmin(entry.email, admin);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'self' ? t('removeAdminSelf') : t('genericError'));
    }
    setBusy(false);
  };
  return (
    <div className="card sync-card">
      <h2>{t('adminRole')}</h2>
      {entry.mainAdmin ? <p className="muted small">{t('mainAdminHint')}</p> : (
        <>
          <p className="muted small">{t(entry.isAdmin ? 'isAdminHint' : 'makeAdminHint')}</p>
          <div className="actions">
            {entry.isAdmin
              ? <button type="button" className="btn ghost danger" disabled={busy} onClick={() => change(false)}>{t('removeAdmin')}</button>
              : <button type="button" className="btn" disabled={busy} onClick={() => change(true)}>{t('makeAdmin')}</button>}
          </div>
        </>
      )}
      {error && <div className="notice error small">{error}</div>}
    </div>
  );
}

function SettingsCard({ entry, classes, onSaved }: { entry: AllowedEmail; classes: ClassNode[]; onSaved: () => void }) {
  const { t } = useI18n();
  const [classIds, setClassIds] = useState(entry.classIds);
  const [menus, setMenus] = useState(entry.menus);
  const [enabled, setEnabled] = useState(entry.upload.enabled);
  const [from, setFrom] = useState(dayFromIso(entry.upload.from));
  const [to, setTo] = useState(dayFromIso(entry.upload.to));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const toggle = (id: number) => setClassIds(classIds.includes(id) ? classIds.filter((x) => x !== id) : [...classIds, id]);
  const toggleMenu = (menu: BankMenu) => setMenus(menus.includes(menu) ? menus.filter((x) => x !== menu) : [...menus, menu]);
  const badRange = from !== '' && to !== '' && from > to;

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await Promise.all([
        api.admin.setEmailClasses(entry.email, classIds),
        api.admin.setEmailMenus(entry.email, menus),
        api.admin.setEmailUpload(entry.email, { enabled, from: dayStartIso(from), to: dayEndIso(to) }),
      ]);
      setMessage({ text: t('saved') });
      onSaved();
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
    setBusy(false);
  };

  // Admins see every class and always send their results; there is nothing to set.
  if (entry.isAdmin) {
    return (
      <div className="card sync-card">
        <p className="muted">{t('adminSettingsFixed')}</p>
      </div>
    );
  }

  return (
    <div className="card sync-card">
      <h2>{t('colClasses')}</h2>
      <p className="muted small">{t('classesHint')}</p>
      <div className="class-checks">
        {classes.map((k) => (
          <label key={k.id} className="check">
            <input type="checkbox" checked={classIds.includes(k.id)} onChange={() => toggle(k.id)} />
            {k.name}
          </label>
        ))}
      </div>
      <h2>{t('colMenus')}</h2>
      <p className="muted small">{t('menusHint')}</p>
      <div className="class-checks">
        {BANK_MENUS.map((menu) => (
          <label key={menu} className="check">
            <input type="checkbox" checked={menus.includes(menu)} onChange={() => toggleMenu(menu)} />
            {t(MENU_LABELS[menu])}
          </label>
        ))}
      </div>
      <h2>{t('colUpload')}</h2>
      <p className="muted small">{t('uploadHint')}</p>
      <div className="class-checks">
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          {t('uploadEnabled')}
        </label>
        <label className="check">
          {t('uploadFrom')}
          <input type="date" value={from} disabled={!enabled} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="check">
          {t('uploadTo')}
          <input type="date" value={to} disabled={!enabled} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      {message && <div className={message.bad ? 'notice error' : 'notice info'}>{message.text}</div>}
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy || badRange} onClick={save}>{t('save')}</button>
      </div>
    </div>
  );
}

/** The code this user types with their email to open the app offline (migration 0016). */
function OfflineCodeCard({ entry, onSaved }: { entry: AllowedEmail; onSaved: () => void }) {
  const { t } = useI18n();
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const change = async (action: 'new' | 'clear') => {
    if (action === 'clear' && !await ask({ message: t('offlineCodeClear'), tone: 'danger' })) return;
    setBusy(true);
    setFailed(false);
    try {
      await api.admin.setOfflineCode(entry.email, action);
      onSaved();
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  return (
    <div className="card sync-card">
      <h2>{t('offlineCodeTitle')}</h2>
      <p className="muted small">{t('offlineCodeHint')}</p>
      {entry.offlineCode ? <p className="offline-code">{entry.offlineCode}</p> : <p className="muted">{t('offlineCodeNone')}</p>}
      {!entry.userName && <div className="notice info">{t('offlineCodeNeverSignedIn')}</div>}
      {failed && <div className="notice error">{t('genericError')}</div>}
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy} onClick={() => change('new')}>{t('offlineCodeNew')}</button>
        {entry.offlineCode && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => change('clear')}>{t('offlineCodeClear')}</button>
        )}
      </div>
    </div>
  );
}

function UploadsCard({ email, query }: { email: string; query: URLSearchParams }) {
  const { t, num, date } = useI18n();
  const ask = useConfirm();
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  const page = Number(query.get('page') ?? '1') || 1;
  const queryKey = `${email}|${from}|${to}|${page}`;
  const { data, error, reload } = useLoad(() => {
    const q = new URLSearchParams({ email, page: String(page) });
    const fromIso = dayStartIso(from);
    const toIso = dayEndIso(to);
    if (fromIso) q.set('from', fromIso);
    if (toIso) q.set('to', toIso);
    return api.admin.uploads(q);
  }, [queryKey]);
  const [selected, setSelected] = useState<number[]>([]);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  useEffect(() => setSelected([]), [queryKey]);

  const path = `/admin/users/${encodeURIComponent(email)}`;
  const setFilter = (change: Record<string, string | number | null>) => navigate(path, { from, to, ...change, page: null });

  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;

  const allShown = data.items.length > 0 && data.items.every((r) => selected.includes(r.attemptId));
  const toggle = (id: number) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const remove = async () => {
    if (!await ask({ message: t('uploadsDeleteConfirm', { n: selected.length }), tone: 'danger', confirmLabel: t('delete') })) return;
    setMessage(null);
    try {
      const done = await api.admin.deleteUploads(selected);
      setMessage({ text: t('uploadsDeleted', { a: done.attempts, e: done.exams }) });
      setSelected([]);
      reload();
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
  };

  return (
    <div className="card sync-card">
      <div className="sync-card-head">
        <h2>{t('uploadsTitle')}</h2>
        <span className="muted small">{t('uploadsN', { n: data.total })}</span>
      </div>
      <p className="muted small">{t('uploadsHint')}</p>
      <div className="toolbar filters">
        <label className="check">
          {t('uploadsArrivedFrom')}
          <input type="date" value={from} onChange={(e) => setFilter({ from: e.target.value })} />
        </label>
        <label className="check">
          {t('uploadTo')}
          <input type="date" value={to} onChange={(e) => setFilter({ to: e.target.value })} />
        </label>
        {(from || to) && (
          <a className="btn ghost small" href={href(path)}>{t('clearFilters')}</a>
        )}
        {selected.length > 0 && (
          <button type="button" className="btn small danger" onClick={remove}>
            {t('uploadsDeleteN', { n: selected.length })}
          </button>
        )}
      </div>
      {message && <div className={message.bad ? 'notice error' : 'notice info'}>{message.text}</div>}
      {data.items.length === 0 ? <div className="empty"><p>{t('uploadsNone')}</p></div> : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label={t('selectAll')} checked={allShown}
                    onChange={() => setSelected(allShown ? [] : data.items.map((r) => r.attemptId))} />
                </th>
                <th>{t('uploadsColArrived')}</th>
                <th>{t('uploadsColExam')}</th>
                <th>{t('uploadsColTaken')}</th>
                <th>{t('uploadsColScore')}</th>
                <th>{t('uploadsColDevice')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.attemptId}>
                  <td><input type="checkbox" checked={selected.includes(r.attemptId)} onChange={() => toggle(r.attemptId)} /></td>
                  <td className="small">{date(r.uploadedAt)}</td>
                  <td>
                    {/* In the app, attempt pages read the phone's own database, which uses other ids. */}
                    {localMode ? r.examTitle : <a href={`#/attempt/${r.attemptId}`}>{r.examTitle}</a>}
                    {r.examType === 'written' && <span className="badge written-tag">{t('typeWritten')}</span>}
                    {r.status === 'expired' && <span className="badge">{t('status_expired')}</span>}
                  </td>
                  <td className="small">{date(r.startedAt)}</td>
                  <td className="small">
                    {r.examType === 'written' ? t('knewOf', { a: num(r.knewCount), n: num(r.questionCount) }) : (<>
                      {num(r.score)} / {num(r.fullMarks)}
                      <span className="muted"> · ✓{num(r.correctCount)} ✗{num(r.wrongCount)} –{num(r.skippedCount)}</span>
                    </>)}
                  </td>
                  <td className="muted small"><code>{r.device}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total}
        onPage={(p) => navigate(path, { from, to, page: p })} />
    </div>
  );
}
