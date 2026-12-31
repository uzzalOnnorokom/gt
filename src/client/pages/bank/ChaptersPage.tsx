import { useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { PageSizeBox, Pagination, usePagedList } from '../../components';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';
import { NewSubjectChildDialog } from './SubjectTopicsPage';

/** Every subject's chapters in one list, narrowed by ?class= and ?subject=: the Chapter menu. */
export function ChaptersPage({ query, canEdit }: { query: URLSearchParams; canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();

  const classId = Number(query.get('class')) || null;
  const subjectId = Number(query.get('subject')) || null;
  const q = search.trim().toLowerCase();
  const shownClasses = (classes ?? []).filter((k) => !classId || k.id === classId);
  const subjects = shownClasses.flatMap((k) => k.subjects.map((s) => ({ ...s, classId: k.id, className: k.name })));
  // In each subject's own order, the order its chapters were made in.
  const chapters = subjects
    .filter((s) => !subjectId || s.id === subjectId)
    .flatMap((s) => s.chapters.map((h) => ({ ...h, subjectId: s.id, subjectName: s.name, classId: s.classId, className: s.className })))
    .filter((h) => !q || h.name.toLowerCase().includes(q));
  const paged = usePagedList(chapters, `${classId}|${subjectId}|${q}`);

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;

  const remove = async (id: number, name: string) => {
    const result = await deleteNode('chapters', id, name);
    if (result === 'cancelled') return;
    setMessage(result);
    if (result === null) reload();
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navChapterList')}</h1>
          <span className="muted small">{num(chapters.length)}</span>
        </div>
        {canEdit && <button type="button" className="btn primary" onClick={() => setCreating(true)}>+ {t('newChapter')}</button>}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar filters">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={classId ?? ''} onChange={(e) => navigate('/bank/chapters', { class: e.target.value })}>
          <option value="">{t('allClasses')}</option>
          {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <select value={subjectId ?? ''}
          onChange={(e) => navigate('/bank/chapters', { class: query.get('class'), subject: e.target.value })}>
          <option value="">{t('allSubjects')}</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{classId ? s.name : `${s.className} › ${s.name}`}</option>)}
        </select>
        <PageSizeBox value={paged.pageSize} onChange={paged.setPageSize} />
      </div>

      {chapters.length === 0 ? <div className="empty"><p>{t(q || subjectId || classId ? 'noChaptersFound' : 'noChapters')}</p></div> : (
        <>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('chapterName')}</th>
                  <th>{t('subjectName')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  {canEdit && <th aria-label="actions" />}
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <a className="row-title"
                        href={href('/bank/questions', { class: h.classId, subject: h.subjectId, chapter: h.id })}>{h.name}</a>
                    </td>
                    <td className="muted small">
                      <a href={`#/bank/subjects/${h.subjectId}`}>{h.subjectName}</a>
                      {!classId && <> · {h.className}</>}
                    </td>
                    <td className="num">{num(h.questionCount)}</td>
                    <td className="num">{num(h.mcqCount)}</td>
                    {canEdit && (
                      <td className="row-actions">
                        <button type="button" className="btn ghost small"
                          onClick={() => setDialog({ mode: 'rename', level: 'chapters', id: h.id, name: h.name })}>{t('edit')}</button>
                        <button type="button" className="btn ghost small danger" onClick={() => remove(h.id, h.name)}>{t('delete')}</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={paged.page} pageSize={paged.pageSize} total={chapters.length} onPage={paged.setPage} />
          <p className="muted small">{t('chapterMoveHint')}</p>
        </>
      )}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
      {creating && (
        <NewSubjectChildDialog
          level="chapters"
          classes={classes}
          startClassId={classId}
          startSubjectId={subjectId}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            reload();
          }}
        />
      )}
    </section>
  );
}
