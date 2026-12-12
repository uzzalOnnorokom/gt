import { useState, type FormEvent } from 'react';
import type { ImportSheetRow } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { useI18n, type TextKey } from '../../i18n';
import { navigate } from '../../router';
import { PlacementSelect, type Placement } from '../../components';
import { AddTabs } from './AddQuestionsPage';
import { sourceName } from './SourcesPage';

const MAX_ROWS = 500;
const ROWS_PER_REQUEST = 50;

/** The spreadsheet columns, in template order. The Worker maps them in imports.ts. */
const GUIDE: { column: string; need: TextKey; what: TextKey; example: string }[] = [
  { column: 'class', need: 'reqOptional', what: 'guideClass', example: 'Class 11' },
  { column: 'subject', need: 'reqOptional', what: 'guideSubject', example: 'Accounting' },
  { column: 'chapter', need: 'reqOptional', what: 'guideChapter', example: 'Chapter 1' },
  { column: 'type', need: 'reqOptional', what: 'guideType', example: 'mcq' },
  { column: 'question', need: 'reqRequired', what: 'guideQuestion', example: 'OSI মডেলের কোন স্তর routing করে?' },
  { column: 'option_a … option_h', need: 'reqMcq', what: 'guideOptions', example: 'Physical | Network | …' },
  { column: 'answer', need: 'reqRequired', what: 'guideAnswer', example: 'B' },
  { column: 'explanation', need: 'reqRequired', what: 'guideExplanation', example: 'Routing নেটওয়ার্ক স্তরের কাজ।' },
  { column: 'tags', need: 'reqOptional', what: 'guideTopics', example: 'computer-network, network-layer' },
  { column: 'source_exam', need: 'reqOptional', what: 'guideSourceExam', example: 'bangladesh-bank-2023-assistant-programmer' },
  { column: 'source_url', need: 'reqOptional', what: 'guideSourceUrl', example: 'https://example.com/paper' },
  { column: 'locator', need: 'reqOptional', what: 'guideLocator', example: 'MCQ 12' },
  { column: 'answer_origin', need: 'reqOptional', what: 'guideAnswerOrigin', example: 'worked' },
  { column: 'answer_source_url', need: 'reqPublished', what: 'guideAnswerSourceUrl', example: 'https://example.com/answers' },
];

const TEMPLATE_HEADERS = [
  'class', 'subject', 'chapter', 'type', 'question', 'option_a', 'option_b', 'option_c', 'option_d', 'answer', 'explanation',
  'tags', 'source_exam', 'source_url', 'locator', 'answer_origin', 'answer_source_url',
];
const TEMPLATE_ROWS = [
  ['', 'Computer Networks', '', 'mcq', 'OSI মডেলের কোন স্তর routing করে?', 'Physical', 'Network', 'Transport', 'Session', 'B',
    'Routing নেটওয়ার্ক স্তরের কাজ।', 'computer-network, network-layer', '', '', 'MCQ 1', 'worked', ''],
  ['', 'Operating Systems', '', 'written', 'Deadlock-এর চারটি শর্ত লেখো।', '', '', '', '', 'Mutual exclusion, hold and wait, no preemption, circular wait.',
    'চারটি শর্ত একসাথে থাকলেই deadlock হতে পারে।', 'deadlock', '', '', 'Written 1', 'worked', ''],
];

async function downloadTemplate() {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const header = TEMPLATE_HEADERS.map((value) => ({ value, fontWeight: 'bold' as const }));
  await writeXlsxFile([header, ...TEMPLATE_ROWS.map((row) => row.map((value) => ({ value })))], {
    columns: TEMPLATE_HEADERS.map((h) => ({ width: h === 'question' || h === 'explanation' ? 45 : 18 })),
  }).toFile('question-import-template.xlsx');
}

const cellText = (value: unknown) => {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
};

/** Reads the first sheet: row 1 holds the column titles, each later non-empty row one question. */
async function readQuestionSheet(file: File): Promise<ImportSheetRow[]> {
  const { readSheet } = await import('read-excel-file/browser');
  const data = await readSheet(file);
  const titles = (data[0] ?? []).map(cellText);
  return data.slice(1)
    .map((row, i) => ({
      rowNumber: i + 2,
      cells: Object.fromEntries(
        titles.map((title, j) => [title, cellText(row[j])] as const).filter(([title, value]) => title && value),
      ),
    }))
    .filter((row) => Object.keys(row.cells).length > 0);
}

const hasQuestionColumn = (rows: ImportSheetRow[]) =>
  rows.some((row) => Object.keys(row.cells).some((title) =>
    ['question', 'prompt', 'প্রশ্ন'].includes(title.trim().toLowerCase())));

export function ImportsPage() {
  const { t, num, date } = useI18n();
  const { data: imports, error, reload } = useLoad(api.imports.list);
  const { data: sources } = useLoad(api.bank.sources);
  const { data: classes } = useLoad(api.bank.classes);
  const [placement, setPlacement] = useState<Placement>({ classId: null, subjectId: null, chapterId: null });
  const [file, setFile] = useState<File | null>(null);
  const [defaultSource, setDefaultSource] = useState('');
  const [defaultUrl, setDefaultUrl] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !placement.classId) return;
    setMessage(null);
    let rows: ImportSheetRow[];
    try {
      rows = await readQuestionSheet(file);
    } catch {
      setMessage(t('readFailed'));
      return;
    }
    if (rows.length === 0) return setMessage(t('emptyFile'));
    if (!hasQuestionColumn(rows)) return setMessage(t('noQuestionColumn'));
    if (rows.length > MAX_ROWS) return setMessage(t('tooManyRows'));

    setProgress({ done: 0, total: rows.length });
    try {
      const { id } = await api.imports.create({
        fileName: file.name,
        defaultClassId: placement.classId,
        defaultSubjectId: placement.subjectId,
        defaultExamOriginId: defaultSource ? Number(defaultSource) : null,
        defaultSourceUrl: defaultUrl.trim() || null,
      });
      for (let i = 0; i < rows.length; i += ROWS_PER_REQUEST) {
        await api.imports.addRows(id, rows.slice(i, i + ROWS_PER_REQUEST));
        setProgress({ done: Math.min(i + ROWS_PER_REQUEST, rows.length), total: rows.length });
      }
      navigate(`/bank/imports/${id}`);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'too_many_rows' ? t('tooManyRows') : t('genericError'));
      setProgress(null);
    }
  };

  return (
    <section className="imports">
      <div className="page-head">
        <div>
          <h1>{t('importTitle')}</h1>
          <p className="muted">{t('importIntro')}</p>
        </div>
      </div>
      <AddTabs active="excel" />

      <div className="card form-card">
        <div className="page-head compact-head">
          <h2>{t('formatTitle')}</h2>
          <button type="button" className="btn ghost small" onClick={downloadTemplate}>⬇ {t('downloadTemplate')}</button>
        </div>
        <p className="muted small">{t('formatIntro')}</p>
        <div className="table-wrap">
          <table className="table guide">
            <thead>
              <tr><th>{t('colColumn')}</th><th>{t('colRequired')}</th><th>{t('colWhat')}</th><th>{t('colExample')}</th></tr>
            </thead>
            <tbody>
              {GUIDE.map((g) => (
                <tr key={g.column}>
                  <td className="mono nowrap">{g.column}</td>
                  <td className="nowrap"><span className={g.need === 'reqRequired' ? 'badge wrong' : 'badge'}>{t(g.need)}</span></td>
                  <td>{t(g.what)}</td>
                  <td className="muted small">{g.example}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <form className="card form-card" onSubmit={upload}>
        <h2>{t('uploadTitle')}</h2>
        {classes && (
          <div className="field">
            <PlacementSelect classes={classes} value={placement} onChange={(p) => setPlacement({ ...p, chapterId: null })} />
            <small className="muted">{t('defaultPlacementHint')}</small>
          </div>
        )}
        <label className="field">
          <span>{t('chooseFile')}</span>
          <input type="file" required accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <div className="row">
          <label className="field">
            <span>{t('defaultSourceLabel')}</span>
            <select value={defaultSource} onChange={(e) => setDefaultSource(e.target.value)}>
              <option value="">{t('noneOption')}</option>
              {sources?.map((s) => <option key={s.id} value={s.id}>{sourceName(s)}</option>)}
            </select>
            <small className="muted">{t('defaultSourceHint')}</small>
          </label>
          <label className="field">
            <span>{t('defaultSourceUrlLabel')}</span>
            <input type="url" pattern="https?://.+" value={defaultUrl} onChange={(e) => setDefaultUrl(e.target.value)} />
          </label>
        </div>
        {message && <div className="notice error">{message}</div>}
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!file || !placement.classId || progress !== null}>
            {progress ? t('uploading', { done: progress.done, n: progress.total }) : t('upload')}
          </button>
        </div>
      </form>

      <h2 className="section-title">{t('pastImports')}</h2>
      {error ? <LoadError onRetry={reload} /> : !imports ? <Loading /> : imports.length === 0 ? (
        <div className="empty"><p>{t('noImports')}</p></div>
      ) : (
        <ul className="history">
          {imports.map((im) => (
            <li key={im.id}>
              <a className="card history-row" href={`#/bank/imports/${im.id}`}>
                <div className="history-main">
                  <strong>{im.fileName}</strong>
                  <span className="muted small">{im.createdBy} · {date(im.createdAt)}{im.defaultPlacement ? ` · ${im.defaultPlacement}` : ''}{im.defaultSource ? ` · ${im.defaultSource}` : ''}</span>
                </div>
                <div className="history-score">
                  <strong>{t('importCounts', { n: im.total, p: im.pending, a: im.approved, r: im.rejected })}</strong>
                  <span className="small">{im.pending ? `${t('review')} →` : num(im.approved)}</span>
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
