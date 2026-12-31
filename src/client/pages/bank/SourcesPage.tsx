import { useMemo, useState, type FormEvent } from 'react';
import type { BankSource, QuestionListItem, SourceInput } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal, PageSizeBox, Pagination, usePagedList } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { plainText } from '../../questionText';
import { href } from '../../router';

export const sourceName = (s: { organization: string; year: number; title: string }) =>
  `${s.organization} ${s.year} — ${s.title}`;

export function SourcesPage({ canEdit }: { canEdit: boolean }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data: sources, error, reload } = useLoad(api.bank.sources);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<BankSource | 'new' | null>(null);
  const [adding, setAdding] = useState<BankSource | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    // The latest added or changed first.
    return (sources ?? []).filter((s) => !q || sourceName(s).toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
  }, [sources, search]);
  // A page of the list at a time; a new search starts from the first page.
  const paged = usePagedList(visible, search);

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
        {canEdit && <button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('newSource')}</button>}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <PageSizeBox value={paged.pageSize} onChange={paged.setPageSize} />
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
            {paged.pageItems.map((source) => (
              <tr key={source.id}>
                <td className="num">{num(source.year)}</td>
                <td>
                  <a href={href('/bank/questions', { source: source.id })} className="row-title">{source.title}</a>
                  <span className="muted small">{source.organization}</span>
                  {canEdit && <span className="muted small mono key-line" title="source_exam">{source.examKey}</span>}
                </td>
                <td className="muted small nowrap">{source.date ?? '—'}</td>
                <td className="num">{num(source.questionCount)}</td>
                <td className="row-actions">
                  {source.sourceUrl && <a className="btn ghost small" href={source.sourceUrl} target="_blank" rel="noreferrer">{t('seeSource')} ↗</a>}
                  {canEdit && (
                    <>
                      <button type="button" className="btn ghost small" onClick={() => setAdding(source)}>{t('sourceAddQuestions')}</button>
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
      <Pagination page={paged.page} pageSize={paged.pageSize} total={visible.length} onPage={paged.setPage} />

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
      {adding && <SourceQuestionsModal source={adding} onClose={() => { setAdding(null); reload(); }} />}
    </section>
  );
}

/** Adds or edits a source exam; also opened from a question, to add a source that is not on the site yet. */
export function SourceForm({ source, onClose, onSaved }: {
  source: BankSource | null;
  onClose: () => void;
  onSaved: (id: number, input: SourceInput) => void;
}) {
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
      const id = source ? (await api.bank.updateSource(source.id, input), source.id) : (await api.bank.createSource(input)).id;
      onSaved(id, input);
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
          <input type="url" pattern="https?://.+" value={sourceUrl} placeholder={t('optional')} onChange={(e) => setSourceUrl(e.target.value)} />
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

/** Finds questions in the bank and links them to a source exam, each with where it appears there. */
function SourceQuestionsModal({ source, onClose }: { source: BankSource; onClose: () => void }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<QuestionListItem[] | null>(null);
  const [locator, setLocator] = useState('');
  const [sourceUrl, setSourceUrl] = useState(source.sourceUrl);
  const [added, setAdded] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const find = async (event: FormEvent) => {
    event.preventDefault();
    if (!search.trim()) return;
    setMessage(null);
    try {
      setResults((await api.bank.questions(new URLSearchParams({ search: search.trim(), size: '20' }))).items);
    } catch {
      setMessage(t('genericError'));
    }
  };

  const add = async (questionId: number) => {
    if (!locator.trim()) {
      setMessage(t('sourceLocatorNeeded'));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await api.bank.linkQuestionSource(questionId, source.id, { sourceUrl: sourceUrl.trim(), locator: locator.trim() });
      setAdded(new Set(added).add(questionId));
      setLocator('');
    } catch {
      setMessage(t('invalidForm'));
    }
    setBusy(false);
  };

  return (
    <Modal title={t('sourceAddQuestionsTitle', { name: sourceName(source) })} onClose={onClose} wide>
      <div className="modal-form">
        <div className="row">
          <label className="field">
            <span>{t('locator')}</span>
            <input type="text" maxLength={200} placeholder={t('locatorHint')} value={locator} onChange={(e) => setLocator(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('sourceLink')}</span>
            <input type="url" pattern="https?://.+" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
          </label>
        </div>
        <form className="toolbar" onSubmit={find}>
          <input type="search" placeholder={t('sourceQuestionSearch')} value={search} autoFocus onChange={(e) => setSearch(e.target.value)} />
          <button type="submit" className="btn">{t('search')}</button>
        </form>
        {message && <div className="notice error">{message}</div>}
        {results && results.length === 0 && <p className="muted">{t('sourceNoQuestions')}</p>}
        {results && results.length > 0 && (
          <ul className="source-question-results">
            {results.map((q) => (
              <li key={q.id}>
                <span className="muted small mono">#{q.id}</span>
                <span className="source-question-prompt">{plainText(q.prompt).length > 160 ? `${plainText(q.prompt).slice(0, 160)}…` : plainText(q.prompt)}</span>
                {added.has(q.id)
                  ? <span className="badge">{t('sourceQuestionAdded')}</span>
                  : <button type="button" className="btn ghost small" disabled={busy} onClick={() => add(q.id)}>{t('sourceQuestionAdd')}</button>}
              </li>
            ))}
          </ul>
        )}
        <div className="modal-actions">
          <a className="btn ghost" href={href('/bank/questions/new', { source: source.id })}>{t('sourceNewQuestion')}</a>
          <button type="button" className="btn primary" onClick={onClose}>{t('done')}</button>
        </div>
      </div>
    </Modal>
  );
}
