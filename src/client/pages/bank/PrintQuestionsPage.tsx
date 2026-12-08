import { useEffect, useState } from 'react';
import type { PrintQuestion } from '../../../shared/types';
import { api } from '../../api';
import { LoadError, Loading, OPTION_LABELS } from '../../common';
import { placementText } from '../../components';
import { useI18n } from '../../i18n';
import { href } from '../../router';
import { InlineText, QuestionText } from '../../questionText';

// More than this makes the browser's print preview very slow; the admin is asked to narrow the filters.
const MAX_PRINT = 2000;
// Options shorter than this sit two to a row.
const SHORT_OPTION = 38;

type AnswerMode = 'inline' | 'key' | 'none';

/**
 * The filtered questions laid out for paper. The browser's print dialog saves it as a PDF,
 * which keeps Bangla text shaped correctly without bundling a font into a PDF library.
 */
export function PrintQuestionsPage({ query }: { query: URLSearchParams }) {
  const { t, num, lang } = useI18n();
  const queryKey = query.toString();
  const [questions, setQuestions] = useState<PrintQuestion[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const [title, setTitle] = useState('');
  const [answers, setAnswers] = useState<AnswerMode>('inline');
  const [explanations, setExplanations] = useState(true);
  const [headings, setHeadings] = useState(true);

  useEffect(() => {
    let live = true;
    setQuestions(null);
    setError(false);
    (async () => {
      const all: PrintQuestion[] = [];
      for (let page = 1; ; page++) {
        const params = new URLSearchParams(query);
        params.set('page', String(page));
        const result = await api.bank.printQuestions(params);
        if (!live) return;
        all.push(...result.items);
        setTotal(result.total);
        if (result.items.length < result.pageSize || all.length >= Math.min(result.total, MAX_PRINT)) break;
      }
      setQuestions(all.slice(0, MAX_PRINT));
    })().catch(() => live && setError(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, version]);

  // The PDF's file name comes from the page title.
  const shownTitle = title.trim() || t('printDefaultTitle');
  useEffect(() => {
    const before = document.title;
    document.title = shownTitle;
    return () => {
      document.title = before;
    };
  }, [shownTitle]);

  const back = href('/bank/questions', Object.fromEntries(query));
  if (error) return <LoadError onRetry={() => setVersion((v) => v + 1)} />;

  const labels = OPTION_LABELS[lang];
  const places = questions ? [...new Set(questions.map(placeOf))] : [];
  const subtitle = places.length === 1 ? places[0] : places.length > 1 ? t('printPlacesN', { n: places.length }) : '';

  return (
    <section className="print-page">
      <div className="no-print">
        <div className="page-head">
          <div>
            <h1>{t('printTitle')}</h1>
            <span className="muted small">
              {questions ? t('questionsN', { n: questions.length }) : t('printLoading', { n: total })}
            </span>
          </div>
          <a className="btn ghost" href={back}>← {t('navQuestions')}</a>
        </div>
        {total > MAX_PRINT && <div className="notice warn">{t('printTooMany', { n: total, max: MAX_PRINT })}</div>}
        <div className="card print-controls">
          <label className="field">
            <span>{t('printHeading')}</span>
            <input type="text" value={title} placeholder={t('printDefaultTitle')} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('printAnswers')}</span>
            <select value={answers} onChange={(e) => setAnswers(e.target.value as AnswerMode)}>
              <option value="inline">{t('printAnswersInline')}</option>
              <option value="key">{t('printAnswersKey')}</option>
              <option value="none">{t('printAnswersNone')}</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={explanations && answers !== 'none'} disabled={answers === 'none'}
              onChange={(e) => setExplanations(e.target.checked)} />
            {t('printExplanations')}
          </label>
          <label className="check">
            <input type="checkbox" checked={headings} onChange={(e) => setHeadings(e.target.checked)} />
            {t('printGroupHeadings')}
          </label>
          <button type="button" className="btn primary" disabled={!questions?.length} onClick={() => window.print()}>
            {t('printSave')}
          </button>
          <p className="muted small print-hint">{t('printHint')}</p>
        </div>
      </div>

      {!questions ? <Loading /> : questions.length === 0 ? (
        <div className="empty"><p>{t('noQuestions')}</p></div>
      ) : (
        <article className="print-sheet">
          <header className="print-sheet-head">
            <h1>{shownTitle}</h1>
            <p>{[subtitle, t('questionsN', { n: questions.length })].filter(Boolean).join(' · ')}</p>
          </header>

          {questions.map((q, i) => {
            const place = placeOf(q);
            const heading = headings && (i === 0 || placeOf(questions[i - 1]) !== place);
            const short = q.options?.every((o) => o.length <= SHORT_OPTION && !o.includes('\n'));
            return (
              <div key={q.id}>
                {heading && <h2 className="print-group">{place}</h2>}
                <div className="print-q">
                  <div className="print-q-head">
                    <span className="print-q-number">{num(i + 1)}.</span>
                    <QuestionText text={q.prompt} />
                  </div>
                  {q.options && (
                    <ol className={short ? 'print-options two' : 'print-options'}>
                      {q.options.map((option, j) => {
                        const right = answers === 'inline' && option === q.answer;
                        return (
                          <li key={option} className={right ? 'right' : undefined}>
                            <span className="print-option-label">{labels[j] ?? j + 1})</span>
                            <span><InlineText text={option} />{right && ' ✓'}</span>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                  {answers === 'inline' && !q.options && (
                    <p className="print-answer"><strong>{t('answer')}:</strong> {q.answer}</p>
                  )}
                  {answers === 'inline' && explanations && q.explanation && (
                    <div className="print-explanation"><strong>{t('explanation')}:</strong> <QuestionText text={q.explanation} /></div>
                  )}
                </div>
              </div>
            );
          })}

          {answers === 'key' && (
            <section className="print-key">
              <h2>{t('printAnswerKey')}</h2>
              {explanations ? (
                <ol className="print-key-list">
                  {questions.map((q, i) => (
                    <li key={q.id}>
                      <strong>{num(i + 1)}. {answerText(q, labels)}</strong>
                      {q.explanation && <QuestionText text={q.explanation} />}
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="print-key-grid">
                  {questions.map((q, i) => (
                    <span key={q.id}><strong>{num(i + 1)}.</strong> {answerText(q, labels)}</span>
                  ))}
                </div>
              )}
            </section>
          )}
        </article>
      )}
    </section>
  );
}

const placeOf = (q: PrintQuestion) => placementText(q.className, q.subjectName, q.chapterName);

/** "খ) 254" for an MCQ, or the written answer itself. */
function answerText(q: PrintQuestion, labels: string[]) {
  if (!q.options) return q.answer;
  const index = q.options.indexOf(q.answer);
  return index < 0 ? q.answer : `${labels[index] ?? index + 1}) ${q.answer}`;
}
