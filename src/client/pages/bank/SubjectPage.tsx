import { useState } from 'react';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';

/** One subject and its chapters. */
export function SubjectPage({ subjectId, isAdmin }: { subjectId: number; isAdmin: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;
  const klass = classes.find((k) => k.subjects.some((s) => s.id === subjectId));
  const subject = klass?.subjects.find((s) => s.id === subjectId);
  if (!klass || !subject) return <div className="empty"><p>{t('notFound')}</p></div>;

  const remove = async (level: 'subjects' | 'chapters', id: number, name: string) => {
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
          {isAdmin && (
            <>
              <button type="button" className="btn ghost"
                onClick={() => setDialog({ mode: 'rename', level: 'subjects', id: subject.id, name: subject.name })}>{t('edit')}</button>
              <button type="button" className="btn ghost danger" onClick={() => remove('subjects', subject.id, subject.name)}>{t('delete')}</button>
              <button type="button" className="btn primary"
                onClick={() => setDialog({ mode: 'create', level: 'chapters', subjectId: subject.id })}>+ {t('newChapter')}</button>
            </>
          )}
        </div>
      </div>
      {message && <div className="notice error">{message}</div>}

      <h2 className="section-title">{t('navChapterList')}</h2>
      {subject.chapters.length === 0 ? <div className="empty"><p>{t('noChapters')}</p></div> : (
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
              {subject.chapters.map((h) => (
                <tr key={h.id}>
                  <td>
                    <a className="row-title" href={href('/bank/questions', { class: klass.id, subject: subject.id, chapter: h.id })}>
                      {h.name}
                    </a>
                  </td>
                  <td className="num">{num(h.questionCount)}</td>
                  <td className="num">{num(h.mcqCount)}</td>
                  <td className="row-actions">
                    {isAdmin && (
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
      )}
      {subject.questionCount > 0 && subject.chapters.length > 0 && (
        <p className="muted small">{t('chapterMoveHint')}</p>
      )}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
    </section>
  );
}
