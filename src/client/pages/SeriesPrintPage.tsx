import { useEffect, useState } from 'react';
import type { ConceptsPrint } from '../../shared/types';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useI18n } from '../i18n';
import { QuestionText } from '../questionText';
import { type AnswerMode, PrintAnswerKey, PrintQuestionItem, PrintSpacingControls, usePrintSpacing } from './bank/PrintQuestionsPage';

/** A series for paper: its concepts in order. */
export function SeriesPrintPage({ seriesId, canEdit }: { seriesId: number; canEdit: boolean }) {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(() => api.concepts.seriesPrint(seriesId), [seriesId]);
  return (
    <ConceptsPrintPage data={data} error={error} reload={reload} heading={t('seriesPrintTitle')}
      backHref={`#${canEdit ? '/bank/series' : '/series'}/${seriesId}`} backLabel={t('navSeries')} />
  );
}

/** One concept for paper. */
export function ConceptPrintPage({ conceptId, canEdit }: { conceptId: number; canEdit: boolean }) {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(() => api.concepts.conceptPrint(conceptId), [conceptId]);
  return (
    <ConceptsPrintPage data={data} error={error} reload={reload} heading={t('conceptPrintTitle')} single
      backHref={`#${canEdit ? '/bank/concepts' : '/concepts'}/${conceptId}`} backLabel={t(canEdit ? 'navConcepts' : 'navLearn')} />
  );
}

/**
 * Concepts laid out for paper, like the question bank's print view: each concept's text and, for users who may
 * see the bank's questions, its questions after it. The browser's print dialog saves it as a PDF.
 * Questions are numbered through the whole sheet, so the answer key at the end matches them.
 */
function ConceptsPrintPage({ data, error, reload, heading, backHref, backLabel, single = false }: {
  data: ConceptsPrint | null;
  error: unknown;
  reload: () => void;
  heading: string;
  backHref: string;
  backLabel: string;
  /** One concept: no numbers before its title, and no page breaks between concepts to choose. */
  single?: boolean;
}) {
  const { t, num } = useI18n();
  const [title, setTitle] = useState('');
  const [withQuestions, setWithQuestions] = useState(true);
  const [answers, setAnswers] = useState<AnswerMode>('inline');
  const [explanations, setExplanations] = useState(true);
  const [newPages, setNewPages] = useState(false);
  const { spacing, setSpacing, style } = usePrintSpacing();
  const shownTitle = title.trim() || data?.title || '';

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
  if (!data) return <Loading />;

  const mayShowQuestions = data.concepts.some((c) => c.questions !== null);
  const showQuestions = mayShowQuestions && withQuestions;
  const allQuestions = showQuestions ? data.concepts.flatMap((c) => c.questions ?? []) : [];
  // Where each concept's questions start in the sheet's numbering.
  const firstNumber = data.concepts.reduce<number[]>((acc, c, i) =>
    [...acc, i === 0 ? 1 : acc[i - 1] + (showQuestions ? data.concepts[i - 1].questions?.length ?? 0 : 0)], []);

  return (
    <section className="print-page">
      <div className="no-print">
        <div className="page-head">
          <div>
            <h1>{heading}</h1>
            <span className="muted small">{data.title}</span>
          </div>
          <a className="btn ghost" href={backHref}>← {backLabel}</a>
        </div>

        <div className="card print-controls">
          <div className="print-controls-grid">
            <label className="field print-title-field">
              <span>{t('printHeading')}</span>
              <input type="text" value={title} placeholder={data.title} onChange={(e) => setTitle(e.target.value)} />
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
          <PrintSpacingControls spacing={spacing} onChange={setSpacing} />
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
            {!single && (
              <label className="check">
                <input type="checkbox" checked={newPages} onChange={(e) => setNewPages(e.target.checked)} />
                {t('seriesPrintNewPage')}
              </label>
            )}
            <button type="button" className="btn primary push-right" disabled={!data.concepts.length} onClick={() => window.print()}>
              🖨 {t('printSave')}
            </button>
          </div>
          <p className="muted small print-hint">{t('printHint')}</p>
        </div>
      </div>

      {data.concepts.length === 0 ? <div className="empty"><p>{t('seriesEmpty')}</p></div> : (
        <article className={newPages && !single ? 'print-sheet concept-pages' : 'print-sheet'} style={style}>
          <header className="print-sheet-head">
            <h1>{shownTitle}</h1>
            <p>
              {[
                data.className,
                single ? '' : t('seriesConceptsN', { n: num(data.concepts.length) }),
                showQuestions ? t('questionsN', { n: allQuestions.length }) : '',
              ].filter(Boolean).join(' · ')}
            </p>
            {data.description && <p>{data.description}</p>}
          </header>

          {data.concepts.map((c, i) => (
            <section key={c.id} className="print-concept">
              {/* A single concept's title is already the sheet's heading. */}
              {!single && <h2 className="print-concept-title">{num(i + 1)}. {c.title}</h2>}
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
