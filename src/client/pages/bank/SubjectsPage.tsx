import { useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { PageSizeSelect, Pagination, usePagedList } from '../../components';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';

/** Subjects of every class, or of the class in ?class=. */
export function SubjectsPage({ query, canEdit }: { query: URLSearchParams; canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();

  const classId = Number(query.get('class')) || null;
  const q = search.trim().toLowerCase();
  const subjects = (classes ?? [])
    .filter((k) => !classId || k.id === classId)
    .flatMap((k) => k.subjects.map((s) => ({ ...s, classId: k.id, className: k.name })))
    .filter((s) => !q || s.name.toLowerCase().includes(q));
  const paged = usePagedList(subjects, `${classId}|${q}`);

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;

  const remove = async (id: number, name: string) => {
    const result = await deleteNode('subjects', id, name);
    if (result === 'cancelled') return;
    setMessage(result);
    if (result === null) reload();
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navSubjectList')}</h1>
          <span className="muted small">{num(subjects.length)}</span>
        </div>
        {canEdit && classes.length > 0 && (
          <button type="button" className="btn primary" onClick={() => setDialog({ mode: 'create', level: 'subjects', classId })}>
            + {t('newSubject')}
          </button>
        )}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar">
        <select value={classId ?? ''} onChange={(e) => navigate('/bank/subjects', { class: e.target.value })}>
          <option value="">{t('allClasses')}</option>
          {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <PageSizeSelect value={paged.pageSize} onChange={paged.setPageSize} />
      </div>

      {subjects.length === 0 ? <div className="empty"><p>{t('noSubjects')}</p></div> : (
        <>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('subjectName')}</th>
                  {!classId && <th>{t('className')}</th>}
                  <th className="num">{t('navChapterList')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  <th aria-label="actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((s) => (
                  <tr key={s.id}>
                    <td><a className="row-title" href={`#/bank/subjects/${s.id}`}>{s.name}</a></td>
                    {!classId && <td className="muted small">{s.className}</td>}
                    <td className="num">{num(s.chapters.length)}</td>
                    <td className="num">
                      <a href={href('/bank/questions', { class: s.classId, subject: s.id })}>{num(s.questionCount)}</a>
                    </td>
                    <td className="num">{num(s.mcqCount)}</td>
                    <td className="row-actions">
                      <a className="btn ghost small" href={`#/bank/subjects/${s.id}`}>{t('viewChapters')}</a>
                      {canEdit && (
                        <>
                          <button type="button" className="btn ghost small"
                            onClick={() => setDialog({ mode: 'rename', level: 'subjects', id: s.id, name: s.name })}>{t('edit')}</button>
                          <button type="button" className="btn ghost small danger" onClick={() => remove(s.id, s.name)}>{t('delete')}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={paged.page} pageSize={paged.pageSize} total={subjects.length} onPage={paged.setPage} />
        </>
      )}

      {dialog && <NameDialog dialog={dialog} classes={classes} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
    </section>
  );
}
