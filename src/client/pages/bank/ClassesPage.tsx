import { useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { PageSizeBox, Pagination, usePagedList } from '../../components';
import { useI18n } from '../../i18n';
import { href } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';

export function ClassesPage({ canEdit }: { canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();
  const paged = usePagedList(classes ?? [], '');

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;

  const remove = async (id: number, name: string) => {
    const result = await deleteNode('classes', id, name);
    if (result === 'cancelled') return;
    setMessage(result);
    if (result === null) reload();
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navClassList')}</h1>
          <p className="muted">{t('classesIntro')}</p>
        </div>
        {canEdit && (
          <button type="button" className="btn primary" onClick={() => setDialog({ mode: 'create', level: 'classes' })}>
            + {t('newClass')}
          </button>
        )}
      </div>
      {message && <div className="notice error">{message}</div>}

      {classes.length === 0 ? <div className="empty"><p>{t('noClasses')}</p></div> : (
        <>
          <div className="toolbar">
            <PageSizeBox value={paged.pageSize} onChange={paged.setPageSize} />
            <span className="muted small toolbar-count">{num(classes.length)}</span>
          </div>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('className')}</th>
                  <th className="num">{t('navSubjectList')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  <th aria-label="actions" />
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <a className="row-title" href={href('/bank/subjects', { class: k.id })}>{k.name}</a>
                    </td>
                    <td className="num">{num(k.subjects.length)}</td>
                    <td className="num"><a href={href('/bank/questions', { class: k.id })}>{num(k.questionCount)}</a></td>
                    <td className="num">{num(k.mcqCount)}</td>
                    <td className="row-actions">
                      <a className="btn ghost small" href={href('/bank/subjects', { class: k.id })}>{t('viewSubjects')}</a>
                      {canEdit && (
                        <>
                          <button type="button" className="btn ghost small"
                            onClick={() => setDialog({ mode: 'rename', level: 'classes', id: k.id, name: k.name })}>{t('edit')}</button>
                          <button type="button" className="btn ghost small danger" onClick={() => remove(k.id, k.name)}>{t('delete')}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={paged.page} pageSize={paged.pageSize} total={classes.length} onPage={paged.setPage} />
        </>
      )}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
    </section>
  );
}
