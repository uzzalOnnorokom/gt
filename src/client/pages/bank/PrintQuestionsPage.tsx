import { type CSSProperties, useEffect, useState } from 'react';
import type { PrintQuestion, PrintQuestionPage } from '../../../shared/types';
import { api } from '../../api';
import { LoadError, Loading, OPTION_LABELS } from '../../common';
import { placementText } from '../../components';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { InlineText, QuestionText } from '../../questionText';

// Questions per PDF. A filter matching more makes several parts, each its own PDF.
const PART_SIZES = [50, 100, 200];
const DEFAULT_PART_SIZE = 100;
// Options shorter than this sit two to a row.
const SHORT_OPTION = 38;

export type AnswerMode = 'inline' | 'key' | 'none';

// Text size (%), line spacing, the space between blocks (a multiple of the usual), and how plain text lines up
// (left, or justified to both edges as in a word processor), for every print view.
type PrintSpacing = { size: number; line: number; gap: number; align: 'left' | 'justify' };
const SPACING_KEY = 'examghor.print.spacing';
const DEFAULT_SPACING: PrintSpacing = { size: 100, line: 1.35, gap: 1, align: 'left' };
const SPACING_RANGES = {
  size: { min: 70, max: 140, step: 5 },
  line: { min: 1, max: 2.2, step: 0.05 },
  gap: { min: 0, max: 2.5, step: 0.1 },
} as const;

function savedSpacing(): PrintSpacing {
  try {
    const saved = JSON.parse(localStorage.getItem(SPACING_KEY) ?? '{}');
    const pick = (key: keyof typeof SPACING_RANGES) => {
      const n = Number(saved?.[key]);
      const { min, max } = SPACING_RANGES[key];
      return Number.isFinite(n) && n >= min && n <= max ? n : DEFAULT_SPACING[key];
    };
    return { size: pick('size'), line: pick('line'), gap: pick('gap'), align: saved?.align === 'justify' ? 'justify' : 'left' };
  } catch {
    return DEFAULT_SPACING;
  }
}

/** The sheet's spacing, remembered on this browser, and the style that applies it to a .print-sheet. */
export function usePrintSpacing() {
  const [spacing, setSpacing] = useState(savedSpacing);
  const change = (next: PrintSpacing) => {
    setSpacing(next);
    try {
      localStorage.setItem(SPACING_KEY, JSON.stringify(next));
    } catch {
      // The choice then lasts while the page is open.
    }
  };
  // Justified lines may break long words, as a word processor does; left-aligned ones never do.
  const style = {
    '--print-scale': spacing.size / 100, '--print-line': spacing.line, '--print-gap': spacing.gap,
    '--print-align': spacing.align, '--print-hyphens': spacing.align === 'justify' ? 'auto' : 'manual',
  } as CSSProperties;
  return { spacing, setSpacing: change, style };
}

/** Sliders for text size, line spacing and the space between questions, for when lines or pages break badly, and the alignment. */
export function PrintSpacingControls({ spacing, onChange }: { spacing: PrintSpacing; onChange: (next: PrintSpacing) => void }) {
  const { t, num } = useI18n();
  const slider = (key: keyof typeof SPACING_RANGES, label: string, shown: string) => (
    <label className="field print-spacing-field">
      <span>{label} <span className="muted">{shown}</span></span>
      <input type="range" {...SPACING_RANGES[key]} value={spacing[key]}
        onChange={(e) => onChange({ ...spacing, [key]: Number(e.target.value) })} />
    </label>
  );
  const same = spacing.size === DEFAULT_SPACING.size && spacing.line === DEFAULT_SPACING.line && spacing.gap === DEFAULT_SPACING.gap
    && spacing.align === DEFAULT_SPACING.align;
  return (
    <div className="print-spacing">
      {slider('size', t('printTextSize'), `${num(spacing.size)}%`)}
      {slider('line', t('printLineSpacing'), num(Number(spacing.line.toFixed(2))))}
      {slider('gap', t('printBlockGap'), `×${num(Number(spacing.gap.toFixed(1)))}`)}
      <div className="field print-spacing-field">
        <span>{t('printAlign')}</span>
        <div className="segmented">
          {(['left', 'justify'] as const).map((a) => (
            <button key={a} type="button" className={spacing.align === a ? 'on' : ''} onClick={() => onChange({ ...spacing, align: a })}>
              {t(a === 'left' ? 'printAlignLeft' : 'printAlignJustify')}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className="btn ghost small" disabled={same} onClick={() => onChange(DEFAULT_SPACING)}>
        {t('printSpacingReset')}
      </button>
    </div>
  );
}

/**
 * One part of the filtered questions laid out for paper. The browser's print dialog saves it as a PDF,
 * which keeps Bangla text shaped correctly without bundling a font into a PDF library.
 * The filters, part size and part number live in the URL, so a part can be reopened or shared.
 */
export function PrintQuestionsPage({ query }: { query: URLSearchParams }) {
  const { t } = useI18n();
  const size = PART_SIZES.includes(Number(query.get('size'))) ? Number(query.get('size')) : DEFAULT_PART_SIZE;
  const part = Math.max(1, Number(query.get('part')) || 1);
  const [data, setData] = useState<PrintQuestionPage | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const [title, setTitle] = useState('');
  const [answers, setAnswers] = useState<AnswerMode>('inline');
  const [explanations, setExplanations] = useState(true);
  const [headings, setHeadings] = useState(true);
  const { spacing, setSpacing, style } = usePrintSpacing();

  // The filters alone, without this page's own settings.
  const filters = new URLSearchParams(query);
  filters.delete('size');
  filters.delete('part');
  const filterKey = filters.toString();

  useEffect(() => {
    let live = true;
    setData(null);
    setError(false);
    const params = new URLSearchParams(filterKey);
    params.set('size', String(size));
    params.set('page', String(part));
    api.bank.printQuestions(params).then(
      (result) => live && setData(result),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, [filterKey, size, part, version]);

  const parts = data ? Math.max(1, Math.ceil(data.total / size)) : 1;
  const first = (part - 1) * size + 1;
  const last = data ? Math.min(part * size, data.total) : 0;
  const baseTitle = title.trim() || t('printDefaultTitle');
  const shownTitle = parts > 1 ? `${baseTitle} — ${t('printPartN', { n: part })}` : baseTitle;

  // The PDF's file name comes from the page title.
  useEffect(() => {
    const before = document.title;
    document.title = shownTitle;
    return () => {
      document.title = before;
    };
  }, [shownTitle]);

  const go = (change: { size?: number; part?: number }) =>
    navigate('/bank/questions/print', { ...Object.fromEntries(filters), size: change.size ?? size, part: change.part ?? part });

  if (error) return <LoadError onRetry={() => setVersion((v) => v + 1)} />;

  const questions = data?.items ?? null;
  const places = questions ? [...new Set(questions.map(placeOf))] : [];
  const subtitle = places.length === 1 ? places[0] : places.length > 1 ? t('printPlacesN', { n: places.length }) : '';

  return (
    <section className="print-page">
      <div className="no-print">
        <div className="page-head">
          <div>
            <h1>{t('printTitle')}</h1>
            {data && <span className="muted small">{t('printMatchN', { n: data.total })}</span>}
          </div>
          <a className="btn ghost" href={href('/bank/questions', Object.fromEntries(filters))}>← {t('navQuestions')}</a>
        </div>

        <div className="card print-controls">
          <div className="print-controls-grid">
            <label className="field print-title-field">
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
            <label className="field">
              <span>{t('printPartSize')}</span>
              <select value={size} onChange={(e) => go({ size: Number(e.target.value), part: 1 })}>
                {PART_SIZES.map((n) => <option key={n} value={n}>{t('printPerPdf', { n })}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t('printPart')}</span>
              <select value={part} disabled={!data || parts < 2} onChange={(e) => go({ part: Number(e.target.value) })}>
                {Array.from({ length: parts }, (_, i) => i + 1).map((p) => (
                  <option key={p} value={p}>
                    {t('printPartRange', { n: p, a: (p - 1) * size + 1, b: Math.min(p * size, data?.total ?? 0) })}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <PrintSpacingControls spacing={spacing} onChange={setSpacing} />
          <div className="print-controls-foot">
            <label className="check">
              <input type="checkbox" checked={explanations && answers !== 'none'} disabled={answers === 'none'}
                onChange={(e) => setExplanations(e.target.checked)} />
              {t('printExplanations')}
            </label>
            <label className="check">
              <input type="checkbox" checked={headings} onChange={(e) => setHeadings(e.target.checked)} />
              {t('printGroupHeadings')}
            </label>
            <button type="button" className="btn primary push-right" disabled={!questions?.length} onClick={() => window.print()}>
              🖨 {t('printSave')}
            </button>
          </div>
          <p className="muted small print-hint">{t('printHint')}</p>
        </div>
      </div>

      {!questions ? <Loading /> : questions.length === 0 ? (
        <div className="empty"><p>{t('noQuestions')}</p></div>
      ) : (
        <article className="print-sheet" style={style}>
          <header className="print-sheet-head">
            <h1>{shownTitle}</h1>
            <p>
              {[
                subtitle,
                parts > 1 ? t('printSheetPart', { a: first, b: last, n: data!.total }) : t('questionsN', { n: questions.length }),
              ].filter(Boolean).join(' · ')}
            </p>
          </header>

          {questions.map((q, i) => {
            const place = placeOf(q);
            const heading = headings && (i === 0 || placeOf(questions[i - 1]) !== place);
            return (
              <div key={q.id}>
                {heading && <h2 className="print-group">{place}</h2>}
                <PrintQuestionItem q={q} n={i + 1} answers={answers} explanations={explanations} />
              </div>
            );
          })}

          {answers === 'key' && <PrintAnswerKey questions={questions} explanations={explanations} />}
        </article>
      )}
    </section>
  );
}

const placeOf = (q: PrintQuestion) => placementText(q.className, q.subjectName, q.chapterName);

type Printable = Pick<PrintQuestion, 'id' | 'prompt' | 'options' | 'answer' | 'explanation'>;

/** One question on the sheet, numbered n, with its answer marked and explained when asked. Also used by a series' PDF. */
export function PrintQuestionItem({ q, n, answers, explanations }: { q: Printable; n: number; answers: AnswerMode; explanations: boolean }) {
  const { t, num, lang } = useI18n();
  const labels = OPTION_LABELS[lang];
  const short = q.options?.every((o) => o.length <= SHORT_OPTION && !o.includes('\n'));
  return (
    <div className="print-q">
      <div className="print-q-head">
        <span className="print-q-number">{num(n)}.</span>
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
        // A written answer may hold code, equations, lists and tables, drawn as in the question.
        <div className="print-answer"><strong>{t('answer')}:</strong> <QuestionText text={q.answer} /></div>
      )}
      {answers === 'inline' && explanations && q.explanation && (
        <div className="print-explanation"><strong>{t('explanation')}:</strong> <QuestionText text={q.explanation} /></div>
      )}
    </div>
  );
}

/** The answer key at the end of the sheet, numbered from 1 in the order given. */
export function PrintAnswerKey({ questions, explanations }: { questions: Printable[]; explanations: boolean }) {
  const { t, num, lang } = useI18n();
  const labels = OPTION_LABELS[lang];
  return (
    <section className="print-key">
      <h2>{t('printAnswerKey')}</h2>
      {explanations ? (
        <ol className="print-key-list">
          {questions.map((q, i) => (
            <li key={`${q.id}-${i}`}>
              <strong>{num(i + 1)}.</strong>{' '}
              {q.options ? <strong><InlineText text={answerText(q, labels)} /></strong> : <QuestionText text={q.answer} />}
              {q.explanation && <QuestionText text={q.explanation} />}
            </li>
          ))}
        </ol>
      ) : (
        <div className="print-key-grid">
          {questions.map((q, i) => (
            <span key={`${q.id}-${i}`}><strong>{num(i + 1)}.</strong> {q.options ? <InlineText text={answerText(q, labels)} /> : <QuestionText text={q.answer} />}</span>
          ))}
        </div>
      )}
    </section>
  );
}

/** "খ) 254" for an MCQ, or the written answer itself. */
function answerText(q: Printable, labels: string[]) {
  if (!q.options) return q.answer;
  const index = q.options.indexOf(q.answer);
  return index < 0 ? q.answer : `${labels[index] ?? index + 1}) ${q.answer}`;
}
