import { useMemo, useState, type FormEvent } from 'react';
import type { BankSource } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { href } from '../../router';

export const sourceName = (s: { organization: string; year: number; title: string }) =>
  `${s.organization} ${s.year} — ${s.title}`;

export function SourcesPage({ isAdmin }: { isAdmin: boolean }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data: sources, error, reload } = useLoad(api.bank.sources);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<BankSource | 'new' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (sources ?? []).filter((s) => !q || sourceName(s).toLowerCase().includes(q));
  }, [sources, search]);

  if (error) return <LoadError onRetry={reload} />;
  if (!sources) return <Loading />;

  const remove = async (source: BankSource) => {
    if (!await ask({ message: t('deleteSourceConfirm', { name: sourceName(source) }), tone: 'danger' })) return;
    setMessage(null);
    try {
      await api.bank.deleteSource(source.id);
      reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'source_has_questions') {
        setMessage(t('sourceHasQuestions', { n: Number(e.body.questions) }));
      } else if (e instanceof ApiError && e.code === 'source_in_use') {
        setMessage(t('sourceInUse', { n: Number(e.body.exams) }));
      } else {
        setMessage(t('genericError'));
      }
    }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navSources')}</h1>
          <span className="muted small">{num(sources.length)}</span>
        </div>
        {isAdmin && <button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('newSource')}</button>}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="num">{t('colYear')}</th>
              <th>{t('colExamTitle')}</th>
              <th>{t('colDate')}</th>
              <th className="num">{t('colQuestions')}</th>
              <th aria-label="actions" />
            </tr>
          </thead>
          <tbody>
            {visible.map((source) => (
              <tr key={source.id}>
                <td className="num">{num(source.year)}</td>
                <td>
                  <a href={href('/bank/questions', { source: source.id })} className="row-title">{source.title}</a>
                  <span className="muted small">{source.organization}</span>
                  {isAdmin && <span className="muted small mono key-line" title="source_exam">{source.examKey}</span>}
                </td>
                <td className="muted small nowrap">{source.date ?? '—'}</td>
                <td className="num">{num(source.questionCount)}</td>
                <td className="row-actions">
                  <a className="btn ghost small" href={source.sourceUrl} target="_blank" rel="noreferrer">{t('seeSource')} ↗</a>
                  {isAdmin && (
                    <>
                      <button type="button" className="btn ghost small" onClick={() => setEditing(source)}>{t('edit')}</button>
                      <button type="button" className="btn ghost small danger" onClick={() => remove(source)}>{t('delete')}</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <SourceForm
          source={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </section>
  );
}

function SourceForm({ source, onClose, onSaved }: { source: BankSource | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [year, setYear] = useState(source?.year ?? new Date().getFullYear());
  const [organization, setOrganization] = useState(source?.organization ?? '');
  const [title, setTitle] = useState(source?.title ?? '');
  const [date, setDate] = useState(source?.date ?? '');
  const [sourceUrl, setSourceUrl] = useState(source?.sourceUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    const input = { year, organization, title, date: date || null, sourceUrl };
    try {
      if (source) await api.bank.updateSource(source.id, input);
      else await api.bank.createSource(input);
      onSaved();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('duplicateSource') : t('invalidForm'));
      setSaving(false);
    }
  };

  return (
    <Modal title={source ? t('editSource') : t('newSource')} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label className="field">
          <span>{t('colOrganization')}</span>
          <input type="text" required maxLength={200} value={organization} autoFocus
            onChange={(e) => setOrganization(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('colExamTitle')}</span>
          <input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="row">
          <label className="field">
            <span>{t('colYear')}</span>
            <input type="number" required min={1900} max={9999} value={year}
              onChange={(e) => setYear(Math.trunc(Number(e.target.value)))} />
          </label>
          <label className="field">
            <span>{t('colDate')}</span>
            <input type="date" value={date} min={`${year}-01-01`} max={`${year}-12-31`}
              onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <small className="muted">{t('dateHint')}</small>
        <label className="field">
          <span>{t('sourceLink')}</span>
          <input type="url" required pattern="https?://.+" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
        </label>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}
