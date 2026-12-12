import { Fragment, useState, type FormEvent } from 'react';
import type { AllowedEmail } from '../../shared/types';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useConfirm } from '../confirm';
import { useI18n } from '../i18n';

type Editing = { email: string; classIds: number[]; uploadEnabled: boolean; uploadFrom: string; uploadTo: string };

// Upload ranges are whole days in the admin's time zone: from the start of the first day to the end of the last.
// The date inputs hold 'YYYY-MM-DD'; the server stores UTC times.
const dayStartIso = (day: string) => (day ? new Date(`${day}T00:00:00`).toISOString() : null);
const dayEndIso = (day: string) => (day ? new Date(`${day}T23:59:59`).toISOString() : null);
function dayFromIso(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Admins choose which Google emails may sign in, which classes each may use, and whose app results upload. */
export function UsersPage() {
  const { t, date } = useI18n();
  const ask = useConfirm();
  const { data: emails, error, reload } = useLoad(api.admin.allowedEmails);
  const { data: classes, error: classesError, reload: reloadClasses } = useLoad(api.bank.classes);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  // The email being changed: its ticked classes, and whether and from which dates its app results upload.
  const [editing, setEditing] = useState<Editing | null>(null);

  if (error || classesError) return <LoadError onRetry={() => { reload(); reloadClasses(); }} />;
  if (!emails || !classes) return <Loading />;

  const classNames = (entry: AllowedEmail) => (entry.isAdmin || entry.classIds.length === 0
    ? t('allClasses')
    : classes.filter((k) => entry.classIds.includes(k.id)).map((k) => k.name).join(', '));

  const uploadText = (entry: AllowedEmail) => {
    if (entry.isAdmin) return t('uploadAlways');
    if (!entry.upload.enabled) return t('uploadOff');
    const { from, to } = entry.upload;
    if (!from && !to) return t('uploadOnAll');
    return t('uploadOnRange', { from: from ? date(from) : '…', to: to ? date(to) : '…' });
  };

  const startEditing = (entry: AllowedEmail) => setEditing({
    email: entry.email,
    classIds: entry.classIds,
    uploadEnabled: entry.upload.enabled,
    uploadFrom: dayFromIso(entry.upload.from),
    uploadTo: dayFromIso(entry.upload.to),
  });

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await Promise.all([
        api.admin.setEmailClasses(editing.email, editing.classIds),
        api.admin.setEmailUpload(editing.email, {
          enabled: editing.uploadEnabled,
          from: dayStartIso(editing.uploadFrom),
          to: dayEndIso(editing.uploadTo),
        }),
      ]);
      setEditing(null);
      reload();
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
    setBusy(false);
  };

  const toggleClass = (id: number) => editing && setEditing({
    ...editing,
    classIds: editing.classIds.includes(id) ? editing.classIds.filter((x) => x !== id) : [...editing.classIds, id],
  });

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
                <th>{t('colEmail')}</th><th>{t('colStatus')}</th><th>{t('colClasses')}</th><th>{t('colUpload')}</th>
                <th>{t('colAdded')}</th><th aria-label="actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <Fragment key={entry.email}>
                <tr>
                  <td>
                    <span className="row-title">{entry.email}</span>
                    {entry.isAdmin && <span className="badge">admin</span>}
                  </td>
                  <td className="small">
                    {entry.userName
                      ? <span className="badge submitted">{t('signedInAs', { name: entry.userName })}</span>
                      : <span className="muted">{t('notSignedIn')}</span>}
                  </td>
                  <td className="small">
                    {classNames(entry)}
                    {!entry.isAdmin && editing?.email !== entry.email && (
                      <button type="button" className="btn ghost small class-change" onClick={() => startEditing(entry)}>
                        {t('changeClasses')}
                      </button>
                    )}
                  </td>
                  <td className="small">
                    {uploadText(entry)}
                    {!entry.isAdmin && editing?.email !== entry.email && (
                      <button type="button" className="btn ghost small class-change" onClick={() => startEditing(entry)}>
                        {t('changeClasses')}
                      </button>
                    )}
                  </td>
                  <td className="muted small">
                    {entry.isAdmin ? t('fromConfig') : `${entry.addedBy ?? '—'} · ${entry.addedAt ? date(entry.addedAt) : ''}`}
                  </td>
                  <td className="row-actions">
                    {!entry.isAdmin && (
                      <button type="button" className="btn ghost small danger" onClick={() => remove(entry)}>{t('remove')}</button>
                    )}
                  </td>
                </tr>
                {editing?.email === entry.email && (
                  <tr className="class-editor">
                    <td colSpan={6}>
                      <h3>{t('colClasses')}</h3>
                      <p className="muted small">{t('classesHint')}</p>
                      <div className="class-checks">
                        {classes.map((k) => (
                          <label key={k.id} className="check">
                            <input type="checkbox" checked={editing.classIds.includes(k.id)} onChange={() => toggleClass(k.id)} />
                            {k.name}
                          </label>
                        ))}
                      </div>
                      <h3>{t('colUpload')}</h3>
                      <p className="muted small">{t('uploadHint')}</p>
                      <div className="class-checks">
                        <label className="check">
                          <input type="checkbox" checked={editing.uploadEnabled}
                            onChange={(e) => setEditing({ ...editing, uploadEnabled: e.target.checked })} />
                          {t('uploadEnabled')}
                        </label>
                        <label className="check">
                          {t('uploadFrom')}
                          <input type="date" value={editing.uploadFrom} disabled={!editing.uploadEnabled}
                            onChange={(e) => setEditing({ ...editing, uploadFrom: e.target.value })} />
                        </label>
                        <label className="check">
                          {t('uploadTo')}
                          <input type="date" value={editing.uploadTo} disabled={!editing.uploadEnabled}
                            onChange={(e) => setEditing({ ...editing, uploadTo: e.target.value })} />
                        </label>
                      </div>
                      <div className="actions">
                        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>{t('cancel')}</button>
                        <button type="button" className="btn primary" onClick={save}
                          disabled={busy || (editing.uploadFrom !== '' && editing.uploadTo !== '' && editing.uploadFrom > editing.uploadTo)}>
                          {t('save')}
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
