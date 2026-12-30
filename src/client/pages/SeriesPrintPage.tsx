import { useEffect, useState } from 'react';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useI18n } from '../i18n';
import { QuestionText } from '../questionText';
import { type AnswerMode, PrintAnswerKey, PrintQuestionItem } from './bank/PrintQuestionsPage';

/**
 * A series laid out for paper, like the question bank's print view: its concepts in order and, for users who may
 * see the bank's questions, each concept's questions after it. The browser's print dialog saves it as a PDF.
 * Questions are numbered through the whole sheet, so the answer key at the end matches them.
 */
export function SeriesPrintPage({ seriesId, canEdit }: { seriesId: number; canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: series, error, reload } = useLoad(() => api.concepts.seriesPrint(seriesId), [seriesId]);
  const [title, setTitle] = useState('');
  const [withQuestions, setWithQuestions] = useState(true);
  const [answers, setAnswers] = useState<AnswerMode>('inline');
  const [explanations, setExplanations] = useState(true);
  const [newPages, setNewPages] = useState(false);
  const shownTitle = title.trim() || series?.title || '';

  // The PDF's file name comes from the page title.
  useEffect(() => {
    if (!shownTitle) return;
    const before = document.title;
    document.title = shownTitle;
    return () => {
      document.title = before;
    };
  }, [shownTitle]);

  if (error) return <LoadError onRetry={reload} />;
  if (!series) return <Loading />;

  const mayShowQuestions = series.concepts.some((c) => c.questions !== null);
  const showQuestions = mayShowQuestions && withQuestions;
  const allQuestions = showQuestions ? series.concepts.flatMap((c) => c.questions ?? []) : [];
  // Where each concept's questions start in the sheet's numbering.
  const firstNumber = series.concepts.reduce<number[]>((acc, c, i) =>
    [...acc, i === 0 ? 1 : acc[i - 1] + (showQuestions ? series.concepts[i - 1].questions?.length ?? 0 : 0)], []);

  return (
    <section className="print-page">
      <div className="no-print">
        <div className="page-head">
          <div>
            <h1>{t('seriesPrintTitle')}</h1>
            <span className="muted small">{series.title}</span>
          </div>
          <a className="btn ghost" href={`#${canEdit ? '/bank/series' : '/series'}/${series.id}`}>← {t('navSeries')}</a>
        </div>

        <div className="card print-controls">
          <div className="print-controls-grid">
            <label className="field print-title-field">
              <span>{t('printHeading')}</span>
              <input type="text" value={title} placeholder={series.title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {showQuestions && (
              <label className="field">
                <span>{t('printAnswers')}</span>
                <select value={answers} onChange={(e) => setAnswers(e.target.value as AnswerMode)}>
                  <option value="inline">{t('printAnswersInline')}</option>
                  <option value="key">{t('printAnswersKey')}</option>
                  <option value="none">{t('printAnswersNone')}</option>
                </select>
              </label>
            )}
          </div>
          <div className="print-controls-foot">
            {mayShowQuestions && (
              <label className="check">
                <input type="checkbox" checked={withQuestions} onChange={(e) => setWithQuestions(e.target.checked)} />
                {t('seriesPrintQuestions')}
              </label>
            )}
            {showQuestions && (
              <label className="check">
                <input type="checkbox" checked={explanations && answers !== 'none'} disabled={answers === 'none'}
                  onChange={(e) => setExplanations(e.target.checked)} />
                {t('printExplanations')}
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={newPages} onChange={(e) => setNewPages(e.target.checked)} />
              {t('seriesPrintNewPage')}
            </label>
            <button type="button" className="btn primary push-right" disabled={!series.concepts.length} onClick={() => window.print()}>
              🖨 {t('printSave')}
            </button>
          </div>
          <p className="muted small print-hint">{t('printHint')}</p>
        </div>
      </div>

      {series.concepts.length === 0 ? <div className="empty"><p>{t('seriesEmpty')}</p></div> : (
        <article className={newPages ? 'print-sheet concept-pages' : 'print-sheet'}>
          <header className="print-sheet-head">
            <h1>{shownTitle}</h1>
            <p>
              {[
                series.className,
                t('seriesConceptsN', { n: num(series.concepts.length) }),
                showQuestions ? t('questionsN', { n: allQuestions.length }) : '',
              ].filter(Boolean).join(' · ')}
            </p>
            {series.description && <p>{series.description}</p>}
          </header>

          {series.concepts.map((c, i) => (
            <section key={c.id} className="print-concept">
              <h2 className="print-concept-title">{num(i + 1)}. {c.title}</h2>
              <QuestionText text={c.body} />
              {showQuestions && (c.questions?.length ?? 0) > 0 && (
                <>
                  <h3 className="print-concept-questions">{t('seriesPrintQuestionsHead')}</h3>
                  {c.questions!.map((q, j) => (
                    <PrintQuestionItem key={q.id} q={q} n={firstNumber[i] + j} answers={answers} explanations={explanations} />
                  ))}
                </>
              )}
            </section>
          ))}

          {showQuestions && answers === 'key' && allQuestions.length > 0 && (
            <PrintAnswerKey questions={allQuestions} explanations={explanations} />
          )}
        </article>
      )}
    </section>
  );
}
