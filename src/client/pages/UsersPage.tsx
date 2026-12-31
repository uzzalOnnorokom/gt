import { useState, type FormEvent } from 'react';
import type { AllowedEmail } from '../../shared/types';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useConfirm } from '../confirm';
import { useI18n } from '../i18n';
import { MENU_LABELS, userHref } from './UserPage';

/**
 * Admins choose which Google emails may sign in. Each email's own page (UserPage) sets its classes,
 * question bank menus and whose app results upload, and lists the results that arrived.
 */
export function UsersPage() {
  const { t, date } = useI18n();
  const ask = useConfirm();
  const { data: emails, error, reload } = useLoad(api.admin.allowedEmails);
  const { data: classes, error: classesError, reload: reloadClasses } = useLoad(api.bank.classes);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  if (error || classesError) return <LoadError onRetry={() => { reload(); reloadClasses(); }} />;
  if (!emails || !classes) return <Loading />;

  const classNames = (entry: AllowedEmail) => (entry.isAdmin || entry.classIds.length === 0
    ? t('allClasses')
    : classes.filter((k) => entry.classIds.includes(k.id)).map((k) => k.name).join(', '));

  const menuNames = (entry: AllowedEmail) => (entry.isAdmin ? t('allMenus')
    : entry.menus.length === 0 ? '—' : entry.menus.map((m) => t(MENU_LABELS[m])).join(', '));

  const uploadText = (entry: AllowedEmail) => {
    if (entry.isAdmin) return t('uploadAlways');
    if (!entry.upload.enabled) return t('uploadOff');
    const { from, to } = entry.upload;
    if (!from && !to) return t('uploadOnAll');
    return t('uploadOnRange', { from: from ? date(from) : '…', to: to ? date(to) : '…' });
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const list = text.split(/[\s,;]+/).filter(Boolean);
    if (!list.length) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.admin.addAllowedEmails(list);
      setMessage(result.invalid.length
        ? { text: `${t('addedResult', { a: result.added })} ${t('invalidEmails', { v: result.invalid.join(', ') })}`, bad: true }
        : { text: t('addedResult', { a: result.added }) });
      setText(result.invalid.join('\n'));
      reload();
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
    setBusy(false);
  };

  const remove = async (entry: AllowedEmail) => {
    if (!await ask({ message: t('removeEmailConfirm', { email: entry.email }), tone: 'danger', confirmLabel: t('remove') })) return;
    try {
      await api.admin.removeAllowedEmail(entry.email);
      reload();
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
  };

  const q = search.trim().toLowerCase();
  const shown = emails.filter((e) => !q || e.email.includes(q) || (e.userName ?? '').toLowerCase().includes(q));

  return (
    <section className="users">
      <div className="page-head">
        <div>
          <h1>{t('usersTitle')}</h1>
          <p className="muted">{t('usersIntro')}</p>
        </div>
      </div>

      <form className="card form-card" onSubmit={add}>
        <label className="field">
          <span>{t('addEmailsLabel')}</span>
          <textarea rows={3} value={text} placeholder="student1@gmail.com, student2@gmail.com"
            onChange={(e) => setText(e.target.value)} />
        </label>
        {message && <div className={message.bad ? 'notice error' : 'notice info'}>{message.text}</div>}
        <div className="actions">
          <button type="submit" className="btn primary" disabled={busy || !text.trim()}>{t('addEmails')}</button>
        </div>
      </form>

      <div className="toolbar">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="muted small toolbar-count">{t('allowedCount', { n: emails.length })}</span>
      </div>

      {shown.length === 0 ? <div className="empty"><p>{t('noAllowed')}</p></div> : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('colEmail')}</th><th>{t('colStatus')}</th><th>{t('colClasses')}</th><th>{t('colMenus')}</th><th>{t('colUpload')}</th>
                <th>{t('colAdded')}</th><th aria-label="actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.email}>
                  <td>
                    <a className="row-title" href={userHref(entry.email)}>{entry.email}</a>
                    {entry.isAdmin && <span className="badge">admin</span>}
                    {entry.syncHeldSince && <span className="badge expired">{t('syncHeldBadge')}</span>}
                  </td>
                  <td className="small">
                    {entry.userName
                      ? <span className="badge submitted">{t('signedInAs', { name: entry.userName })}</span>
                      : <span className="muted">{t('notSignedIn')}</span>}
                  </td>
                  <td className="small">{classNames(entry)}</td>
                  <td className="small">{menuNames(entry)}</td>
                  <td className="small">{uploadText(entry)}</td>
                  <td className="muted small">
                    {entry.mainAdmin ? t('fromConfig') : `${entry.addedBy ?? '—'} · ${entry.addedAt ? date(entry.addedAt) : ''}`}
                  </td>
                  <td className="row-actions">
                    <a className="btn ghost small" href={userHref(entry.email)}>{t('openUser')}</a>
                    {!entry.isAdmin && (
                      <button type="button" className="btn ghost small danger" onClick={() => remove(entry)}>{t('remove')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
