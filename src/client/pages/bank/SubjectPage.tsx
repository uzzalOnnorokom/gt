import { useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { PageSizeBox, Pagination, usePagedList } from '../../components';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';

/** One subject, its chapters and its topics. */
export function SubjectPage({ subjectId, canEdit }: { subjectId: number; canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();
  const klass = classes?.find((k) => k.subjects.some((s) => s.id === subjectId));
  const subject = klass?.subjects.find((s) => s.id === subjectId);
  // Chapters and topics each in pages of their own.
  const chapters = usePagedList(subject?.chapters ?? [], String(subjectId));
  const topics = usePagedList(subject?.topics ?? [], String(subjectId));

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;
  if (!klass || !subject) return <div className="empty"><p>{t('notFound')}</p></div>;

  const remove = async (level: 'subjects' | 'chapters' | 'subject-topics', id: number, name: string) => {
    const result = await deleteNode(level, id, name);
    if (result === 'cancelled') return;
    setMessage(result);
    if (result !== null) return;
    if (level === 'subjects') navigate('/bank/subjects', { class: klass.id });
    else reload();
  };

  return (
    <section>
      <a className="back-link" href={href('/bank/subjects', { class: klass.id })}>← {klass.name}</a>
      <div className="page-head">
        <div>
          <h1>{subject.name}</h1>
          <span className="muted small">
            {klass.name} · {t('questionsN', { n: subject.questionCount })} · MCQ {num(subject.mcqCount)}
          </span>
        </div>
        <div className="actions">
          <a className="btn ghost" href={href('/bank/questions', { class: klass.id, subject: subject.id })}>{t('viewQuestions')}</a>
          {canEdit && (
            <>
              <button type="button" className="btn ghost"
                onClick={() => setDialog({ mode: 'rename', level: 'subjects', id: subject.id, name: subject.name })}>{t('edit')}</button>
              <button type="button" className="btn ghost danger" onClick={() => remove('subjects', subject.id, subject.name)}>{t('delete')}</button>
              <button type="button" className="btn primary"
                onClick={() => setDialog({ mode: 'create', level: 'chapters', subjectId: subject.id })}>+ {t('newChapter')}</button>
              <button type="button" className="btn primary"
                onClick={() => setDialog({ mode: 'create', level: 'subject-topics', subjectId: subject.id })}>+ {t('newSubjectTopic')}</button>
            </>
          )}
        </div>
      </div>
      {message && <div className="notice error">{message}</div>}

      <h2 className="section-title">{t('navChapterList')}</h2>
      {subject.chapters.length === 0 ? <div className="empty"><p>{t('noChapters')}</p></div> : (
        <>
          <div className="toolbar">
            <PageSizeBox value={chapters.pageSize} onChange={chapters.setPageSize} />
            <span className="muted small toolbar-count">{num(subject.chapters.length)}</span>
          </div>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('chapterName')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  <th aria-label="actions" />
                </tr>
              </thead>
              <tbody>
                {chapters.pageItems.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <a className="row-title" href={href('/bank/questions', { class: klass.id, subject: subject.id, chapter: h.id })}>
                        {h.name}
                      </a>
                    </td>
                    <td className="num">{num(h.questionCount)}</td>
                    <td className="num">{num(h.mcqCount)}</td>
                    <td className="row-actions">
                      {canEdit && (
                        <>
                          <button type="button" className="btn ghost small"
                            onClick={() => setDialog({ mode: 'rename', level: 'chapters', id: h.id, name: h.name })}>{t('edit')}</button>
                          <button type="button" className="btn ghost small danger" onClick={() => remove('chapters', h.id, h.name)}>{t('delete')}</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={chapters.page} pageSize={chapters.pageSize} total={subject.chapters.length} onPage={chapters.setPage} />
        </>
      )}
      {subject.questionCount > 0 && subject.chapters.length > 0 && (
        <p className="muted small">{t('chapterMoveHint')}</p>
      )}

      <h2 className="section-title">{t('subjectTopics')}</h2>
      {subject.topics.length === 0 ? <div className="empty"><p>{t('noSubjectTopics')}</p></div> : (
        <>
          <div className="toolbar">
            <PageSizeBox value={topics.pageSize} onChange={topics.setPageSize} />
            <span className="muted small toolbar-count">{num(subject.topics.length)}</span>
          </div>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('subjectTopicName')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  <th aria-label="actions" />
                </tr>
              </thead>
              <tbody>
                {topics.pageItems.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <a className="row-title" href={href('/bank/questions', { class: klass.id, subject: subject.id, stopic: x.id })}>
                        {x.name}
                      </a>
                    </td>
                    <td className="num">{num(x.questionCount)}</td>
                    <td className="num">{num(x.mcqCount)}</td>
                    <td className="row-actions">
                      {canEdit && (
                        <>
                          <button type="button" className="btn ghost small"
                            onClick={() => setDialog({ mode: 'rename', level: 'subject-topics', id: x.id, name: x.name })}>{t('edit')}</button>
                          <button type="button" className="btn ghost small danger" onClick={() => remove('subject-topics', x.id, x.name)}>
                            {t('delete')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={topics.page} pageSize={topics.pageSize} total={subject.topics.length} onPage={topics.setPage} />
        </>
      )}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
    </section>
  );
}
