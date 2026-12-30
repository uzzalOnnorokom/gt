import { useEffect, useRef, useState } from 'react';
import type { BankSource, BankTopic, ClassNode } from '../../../shared/types';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { guideWithNames } from '../../markupGuide';
import { prepare, recognize } from '../../ocr/engine';
import { extract, type OcrExamInfo, ocrProfileOf, type OcrQuestion, toMarkup } from '../../ocr/extract';

// The OCR tab of Add questions: photos of a question paper go through Tesseract in the browser, and the questions
// are split out by the chosen class's rules (src/client/ocr). Nothing reaches the question bank from here: each set
// of photos is kept as a batch in this browser, to correct, then send to the Markup tab or copy for an AI tool.

type Batch = {
  id: string;
  title: string;
  classId: number;
  createdAt: string;
  info: OcrExamInfo;
  questions: OcrQuestion[];
  raw: string;
};

type Photo = { id: string; file: Blob; url: string; rotate: 0 | 90 | 180 | 270; enhance: boolean };

const BATCHES_KEY = 'examghor.ocr.batches';
const newId = () => Math.random().toString(36).slice(2, 10);

function loadBatches(): Batch[] {
  try {
    return JSON.parse(localStorage.getItem(BATCHES_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function saveBatches(batches: Batch[]) {
  try {
    localStorage.setItem(BATCHES_KEY, JSON.stringify(batches));
  } catch {
    // Storage full or blocked: the batch still lives while the page is open.
  }
}

export function OcrTab({ classes, topics, sources, onToMarkup }: {
  classes: ClassNode[];
  topics: BankTopic[];
  sources: BankSource[];
  onToMarkup: (text: string) => void;
}) {
  const { t, num, date } = useI18n();
  const ask = useConfirm();
  const usable = classes.filter((k) => ocrProfileOf(k.name));
  const [classId, setClassId] = useState(usable[0]?.id ?? 0);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [batches, setBatches] = useState<Batch[]>(loadBatches);
  const [currentId, setCurrentId] = useState<string | null>(() => loadBatches()[0]?.id ?? null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Where the cursor last stood in each question's text, for splitting it there.
  const carets = useRef(new Map<string, number>());
  useEffect(() => saveBatches(batches), [batches]);

  const addFiles = (files: Iterable<Blob>) => {
    const added = [...files].filter((f) => f.type.startsWith('image/'))
      .map((file) => ({ id: newId(), file, url: URL.createObjectURL(file), rotate: 0 as const, enhance: false }));
    if (added.length) setPhotos((current) => [...current, ...added]);
  };
  // A screenshot pasted anywhere on the tab joins the photos.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length) addFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const klass = classes.find((k) => k.id === classId);
  const profile = ocrProfileOf(klass?.name);
  const batch = batches.find((b) => b.id === currentId) ?? null;
  const update = (change: Partial<Batch>) =>
    setBatches((all) => all.map((b) => (b.id === currentId ? { ...b, ...change } : b)));
  const setQuestions = (questions: OcrQuestion[]) => update({ questions });

  const run = async () => {
    if (!profile || !klass) return;
    setError(null);
    try {
      const pages = [];
      for (const [i, photo] of photos.entries()) {
        setProgress(t('ocrPreparing', { n: num(i + 1), m: num(photos.length) }));
        const canvas = await prepare(photo.file, photo);
        pages.push(await recognize(canvas, (p, status) => setProgress(
          status.startsWith('recognizing')
            ? t('ocrReading', { n: num(i + 1), m: num(photos.length), p: num(Math.round(p * 100)) })
            : t('ocrLoading'),
        )));
      }
      const result = extract(profile, pages);
      const next: Batch = {
        id: newId(),
        title: [result.info.title, result.info.post].filter(Boolean).join(' · ') || t('ocrUntitled'),
        classId: klass.id,
        createdAt: new Date().toISOString(),
        info: result.info,
        questions: result.questions,
        raw: pages.map((p) => p.text).join('\n\n— — —\n\n'),
      };
      setBatches((all) => [next, ...all]);
      setCurrentId(next.id);
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setPhotos([]);
    } catch (e) {
      console.error('OCR failed', e);
      setError(t('ocrFailed'));
    }
    setProgress(null);
  };

  const removeBatch = async () => {
    if (!batch || !await ask({ message: t('ocrDeleteBatch', { name: batch.title }), tone: 'danger' })) return;
    const rest = batches.filter((b) => b.id !== batch.id);
    setBatches(rest);
    setCurrentId(rest[0]?.id ?? null);
  };

  const batchClass = classes.find((k) => k.id === batch?.classId);
  const forAi = async () => {
    if (!batch || !batchClass) return;
    const exam = [batch.info.title, batch.info.post, batch.info.jobId && `Job ID ${batch.info.jobId}`].filter(Boolean).join(', ');
    const text = [
      guideWithNames(classes, topics, 'written', batchClass.id, sources),
      '',
      '## তোমার কাজ',
      '',
      `নিচের প্রশ্নগুলো একটা নিয়োগ পরীক্ষার প্রশ্নপত্র থেকে OCR করে নেওয়া${exam ? ` (${exam})` : ''}। OCR-এর বানান ভুল ঠিক করো, কিন্তু প্রশ্নের অর্থ বদলাবে না। উপরের নিয়মে প্রতিটি প্রশ্ন লেখো, সাথে পূর্ণ উত্তর আর ব্যাখ্যা। পরীক্ষাটা "উৎস পরীক্ষার key" তালিকায় থাকলে প্রতিটি প্রশ্নে @source: দাও। পুরো উত্তর একটা code block-এ দাও।`,
      '',
      toMarkup(batchClass.name, batch.questions),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch {
      setCopied(false);
    }
  };

  if (!usable.length) return <div className="notice info">{t('ocrNoClass')}</div>;

  return (
    <div className="ocr-tab">
      <div className="card ocr-input">
        <div className="ocr-input-head">
          <select aria-label={t('className')} value={classId} onChange={(e) => setClassId(Number(e.target.value))}>
            {usable.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
          <span className="muted small">{t('ocrHint')}</span>
        </div>
        <div className="ocr-drop" onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>+ {t('ocrAddPhotos')}</button>
          <span className="muted small">{t('ocrDropHint')}</span>
          <input ref={fileInput} type="file" accept="image/*" multiple hidden
            onChange={(e) => { addFiles(e.target.files ?? []); e.target.value = ''; }} />
        </div>
        {photos.length > 0 && (
          <ul className="ocr-photos">
            {photos.map((p, i) => (
              <li key={p.id} className="ocr-photo">
                <img src={p.url} alt={t('ocrPhotoN', { n: num(i + 1) })} style={{ transform: `rotate(${p.rotate}deg)` }} />
                <div className="ocr-photo-tools">
                  <button type="button" className="btn ghost small" aria-label={t('ocrRotate')}
                    onClick={() => setPhotos(photos.map((x) => (x.id === p.id ? { ...x, rotate: ((x.rotate + 90) % 360) as Photo['rotate'] } : x)))}>↻</button>
                  <label className="check small">
                    <input type="checkbox" checked={p.enhance}
                      onChange={() => setPhotos(photos.map((x) => (x.id === p.id ? { ...x, enhance: !x.enhance } : x)))} />
                    {t('ocrEnhance')}
                  </label>
                  <button type="button" className="btn ghost small danger" aria-label={t('remove')}
                    onClick={() => { URL.revokeObjectURL(p.url); setPhotos(photos.filter((x) => x.id !== p.id)); }}>✕</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="button" className="btn primary" disabled={!photos.length || !!progress} onClick={run}>
            {t('ocrRun', { n: num(photos.length) })}
          </button>
          {progress && <span className="muted small ocr-progress">{progress}</span>}
        </div>
        {error && <div className="notice error">{error}</div>}
      </div>

      {batches.length > 0 && (
        <div className="ocr-batches toolbar">
          <select aria-label={t('ocrBatches')} value={currentId ?? ''} onChange={(e) => setCurrentId(e.target.value)}>
            {batches.map((b) => <option key={b.id} value={b.id}>{b.title} · {date(b.createdAt)}</option>)}
          </select>
          {batch && <button type="button" className="btn ghost small danger" onClick={removeBatch}>{t('delete')}</button>}
        </div>
      )}

      {batch && (
        <section className="ocr-batch">
          <div className="card ocr-info">
            <label className="field">
              <span>{t('ocrBatchTitle')}</span>
              <input type="text" value={batch.title} onChange={(e) => update({ title: e.target.value })} />
            </label>
            <p className="muted small">
              {[batchClass?.name, batch.info.post && `Post: ${batch.info.post}`, batch.info.jobId && `Job ID: ${batch.info.jobId}`,
                batch.info.marks && `Marks: ${batch.info.marks}`, batch.info.time].filter(Boolean).join(' · ')}
              {' · '}{t('ocrQuestionsN', { n: num(batch.questions.length) })}
            </p>
            <div className="actions">
              <button type="button" className="btn primary" disabled={!batch.questions.length || !batchClass}
                onClick={() => batchClass && onToMarkup(toMarkup(batchClass.name, batch.questions))}>{t('ocrToMarkup')}</button>
              <button type="button" className="btn" disabled={!batch.questions.length} onClick={forAi}>
                {copied ? t('guideCopiedShort') : t('ocrCopyForAi')}
              </button>
            </div>
            <small className="muted">{t('ocrNextHint')}</small>
          </div>

          <ol className="ocr-questions">
            {batch.questions.map((q, i) => (
              <li key={q.id} className="card ocr-question">
                <div className="ocr-question-head">
                  <label className="ocr-number">
                    <span className="muted small">{t('ocrNumber')}</span>
                    <input type="text" value={q.number} size={3}
                      onChange={(e) => setQuestions(batch.questions.map((x) => (x.id === q.id ? { ...x, number: e.target.value } : x)))} />
                  </label>
                  {q.marks && <span className="badge">{t('ocrMarks', { v: q.marks })}</span>}
                  {q.section && <span className="muted small ocr-section">{q.section}</span>}
                  <span className="spacer" />
                  <button type="button" className="btn ghost small" disabled={i === 0} title={t('ocrMergeUp')}
                    onClick={() => {
                      const prev = batch.questions[i - 1];
                      setQuestions(batch.questions.flatMap((x) => (x.id === q.id ? []
                        : x.id === prev.id ? [{ ...x, text: `${x.text}\n${q.text}`, marks: x.marks || q.marks }] : [x])));
                    }}>⤒ {t('ocrMergeUp')}</button>
                  <button type="button" className="btn ghost small" title={t('ocrSplitHint')}
                    onClick={() => {
                      const at = carets.current.get(q.id) ?? 0;
                      if (at <= 0 || at >= q.text.length) return;
                      setQuestions(batch.questions.flatMap((x) => (x.id === q.id
                        ? [{ ...x, text: x.text.slice(0, at).trim() },
                          { id: newId(), number: '', text: x.text.slice(at).trim(), marks: '', section: x.section }]
                        : [x])));
                    }}>✂ {t('ocrSplit')}</button>
                  <button type="button" className="btn ghost small" title={t('ocrAddBelow')}
                    onClick={() => setQuestions(batch.questions.flatMap((x) => (x.id === q.id
                      ? [x, { id: newId(), number: '', text: '', marks: '', section: x.section }] : [x])))}>+ {t('ocrAddBelow')}</button>
                  <button type="button" className="btn ghost small danger" aria-label={t('delete')}
                    onClick={() => setQuestions(batch.questions.filter((x) => x.id !== q.id))}>✕</button>
                </div>
                <textarea className="ocr-text" rows={Math.min(14, Math.max(2, q.text.split('\n').length + Math.ceil(q.text.length / 110)))}
                  value={q.text}
                  onSelect={(e) => carets.current.set(q.id, e.currentTarget.selectionStart)}
                  onChange={(e) => setQuestions(batch.questions.map((x) => (x.id === q.id ? { ...x, text: e.target.value } : x)))} />
              </li>
            ))}
          </ol>
          <details className="markup-rules">
            <summary>{t('ocrRaw')}</summary>
            <pre>{batch.raw}</pre>
          </details>
        </section>
      )}
    </div>
  );
}
