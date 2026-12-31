import { useEffect, useRef, useState } from 'react';
import type { BankSource, BankTopic, ClassNode } from '../../../shared/types';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { guideWithNames } from '../../markupGuide';
import { prepare, type Quad, recognize } from '../../ocr/engine';
import { ocrLayoutFor, ocrToPassageMarkup, tidyOcrText } from '../../ocr/english';
import { extract, extractEnglishByBold, type OcrExamInfo, ocrProfileOf, type OcrQuestion, toMarkup } from '../../ocr/extract';
import { guessTopic, passageGuide } from '../../passageMarkup';
import { OcrPhotoEditor } from './OcrPhotoEditor';
import { OcrPreview } from './OcrPreview';

// The OCR tab of Add questions: photos of a question paper go through Tesseract in the browser, and the questions
// are split out by the chosen class's rules (src/client/ocr). Nothing reaches the question bank from here: each set
// of photos is kept as a batch in this browser, to correct, then send to the Markup tab or copy for an AI tool.
// The Passages menu uses it too (mode 'passages'): English papers of any class, read in English alone and split at
// their bold instructions, each passage under the topic chosen on the page or, when none is, the one its bold
// instruction names. Each passage keeps just its topic and its raw text, and goes on as passage markup.

type Batch = {
  id: string;
  title: string;
  classId: number;
  /** Passages: the subject whose topics the questions are matched to. */
  subjectId?: number;
  createdAt: string;
  info: OcrExamInfo;
  questions: OcrQuestion[];
  raw: string;
};

// corners: the part to read, pulled straight (null: the whole photo); preview: a picture of that part for the thumbnail.
type Photo = {
  id: string; file: Blob; url: string; rotate: 0 | 90 | 180 | 270; enhance: boolean; corners: Quad | null; preview: string | null;
};

const BATCHES_KEY = 'examghor.ocr.batches';
const PASSAGE_BATCHES_KEY = 'examghor.ocr.passages';
const newId = () => Math.random().toString(36).slice(2, 10);

function loadBatches(key: string): Batch[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    return [];
  }
}
function saveBatches(key: string, batches: Batch[]) {
  try {
    localStorage.setItem(key, JSON.stringify(batches));
  } catch {
    // Storage full or blocked: the batch still lives while the page is open.
  }
}

export function OcrTab({ classes, topics, sources, onToMarkup, mode = 'questions', classId: startClass, subjectId: startSubject }: {
  classes: ClassNode[];
  topics: BankTopic[];
  sources: BankSource[];
  onToMarkup: (text: string) => void;
  mode?: 'questions' | 'passages';
  classId?: number;
  subjectId?: number;
}) {
  const { t, num, date } = useI18n();
  const ask = useConfirm();
  const passages = mode === 'passages';
  const usable = passages ? classes : classes.filter((k) => ocrProfileOf(k.name));
  const [classId, setClassId] = useState(usable.find((k) => k.id === startClass)?.id ?? usable[0]?.id ?? 0);
  const [subjectId, setSubjectId] = useState(startSubject ?? 0);
  // Passages: the topic every passage read goes under; 0 finds each one's from its bold instruction.
  const [topicId, setTopicId] = useState(0);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const storeKey = passages ? PASSAGE_BATCHES_KEY : BATCHES_KEY;
  const [batches, setBatches] = useState<Batch[]>(() => loadBatches(storeKey));
  const [currentId, setCurrentId] = useState<string | null>(() => loadBatches(storeKey)[0]?.id ?? null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // The photo whose prepared image (what Tesseract will read) is shown.
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Where the cursor last stood in each question's text, for splitting it there.
  const carets = useRef(new Map<string, number>());
  useEffect(() => saveBatches(storeKey, batches), [batches]);

  const addFiles = (files: Iterable<Blob>) => {
    const added = [...files].filter((f) => f.type.startsWith('image/'))
      // English photos are enhanced from the start: black text on white reads best.
      .map((file): Photo => ({ id: newId(), file, url: URL.createObjectURL(file), rotate: 0, enhance: passages, corners: null, preview: null }));
    if (added.length) setPhotos((current) => [...current, ...added]);
    return added.length;
  };
  // An image copied anywhere (a screenshot, "Copy image" in a browser or viewer) and pasted on the tab joins the photos.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      const files = [...(data?.files ?? [])];
      const fromItems = [...(data?.items ?? [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
        .map((i) => i.getAsFile()).filter((f): f is File => !!f);
      const images = files.length ? files : fromItems;
      if (images.length && addFiles(images)) event.preventDefault();
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []);

  // The Paste button reads the clipboard itself, for when Ctrl+V is not at hand (a phone, the app).
  const pasteButton = async () => {
    setPasteNote(null);
    try {
      const items = await navigator.clipboard.read();
      const blobs: Blob[] = [];
      for (const item of items) {
        const type = item.types.find((x) => x.startsWith('image/'));
        if (type) blobs.push(await item.getType(type));
      }
      if (!addFiles(blobs)) setPasteNote(t('ocrPasteNone'));
    } catch {
      setPasteNote(t('ocrPasteBlocked'));
    }
  };
  const setPhoto = (id: string, change: Partial<Photo>) => setPhotos((all) => all.map((x) => (x.id === id ? { ...x, ...change } : x)));
  const editingPhoto = photos.find((p) => p.id === editing);
  const previewPhoto = photos.find((p) => p.id === previewing);

  const klass = classes.find((k) => k.id === classId);
  const profile = passages ? 'english' : ocrProfileOf(klass?.name);
  const subjects = klass?.subjects ?? [];
  const subject = subjects.find((s) => s.id === subjectId) ?? subjects[0];
  const batch = batches.find((b) => b.id === currentId) ?? null;
  const update = (change: Partial<Batch>) =>
    setBatches((all) => all.map((b) => (b.id === currentId ? { ...b, ...change } : b)));
  const setQuestions = (questions: OcrQuestion[]) => update({ questions });

  const run = async () => {
    if (!profile || !klass) return;
    setError(null);
    try {
      const chosen = subject?.topics.find((x) => x.id === topicId)?.name;
      const pages = [];
      for (const [i, photo] of photos.entries()) {
        setProgress(t('ocrPreparing', { n: num(i + 1), m: num(photos.length) }));
        const canvas = await prepare(photo.file, photo);
        pages.push(await recognize(canvas, (p, status) => setProgress(
          status.startsWith('recognizing')
            ? t('ocrReading', { n: num(i + 1), m: num(photos.length), p: num(Math.round(p * 100)) })
            : t('ocrLoading'),
        // A chosen topic means a question or two of one kind: read as one block of text unless it holds a table.
        ), passages ? 'eng' : 'ben+eng', passages ? ocrLayoutFor(chosen) : 'auto'));
      }
      const result = passages
        ? extractEnglishByBold(pages, (instruction) => chosen ?? guessTopic(instruction, subject)?.name ?? '')
        : extract(profile, pages);
      // Each English question's text tidied by its topic's shape (see ocr/english.ts).
      if (passages) result.questions = result.questions.map((q) => ({ ...q, text: tidyOcrText(q.topic, q.text) }));
      const next: Batch = {
        id: newId(),
        title: [result.info.title, result.info.post].filter(Boolean).join(' · ') || t('ocrUntitled'),
        classId: klass.id,
        subjectId: subject?.id,
        createdAt: new Date().toISOString(),
        info: result.info,
        questions: result.questions,
        raw: pages.map((p) => p.text).join('\n\n— — —\n\n'),
      };
      setBatches((all) => [next, ...all]);
      setCurrentId(next.id);
      // The photos stay, so a part of one can be chosen and read again; ✕ or "Clear photos" removes them.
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
  const batchSubject = batchClass?.subjects.find((s) => s.id === batch?.subjectId) ?? batchClass?.subjects[0];
  const markupOf = (b: Batch) => (passages
    ? ocrToPassageMarkup(batchClass!.name, batchSubject, b.questions)
    : toMarkup(batchClass!.name, b.questions));
  const forAi = async () => {
    if (!batch || !batchClass) return;
    if (passages) {
      const text = [
        passageGuide(classes, batchClass.id, batchSubject?.id),
        '',
        '## Your task',
        '',
        'The questions below were read by OCR from photos of an English question paper. Fix the OCR mistakes without changing the meaning, keep the format above, give every blank its answer (and a model answer for written ones), and check each @topic. If I attach the photos too, follow the photos where the OCR text is wrong.',
        '',
        markupOf(batch),
      ].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 4000);
      } catch {
        setCopied(false);
      }
      return;
    }
    const exam = [batch.info.title, batch.info.post, batch.info.jobId && `Job ID ${batch.info.jobId}`].filter(Boolean).join(', ');
    const text = [
      guideWithNames(classes, topics, 'written', batchClass.id, sources),
      '',
      '## তোমার কাজ',
      '',
      `নিচের প্রশ্নগুলো একটা নিয়োগ পরীক্ষার প্রশ্নপত্র থেকে OCR করে নেওয়া${exam ? ` (${exam})` : ''}। OCR-এর বানান ভুল ঠিক করো, কিন্তু প্রশ্নের অর্থ বদলাবে না। উপরের নিয়মে প্রতিটি প্রশ্ন লেখো, সাথে পূর্ণ উত্তর আর ব্যাখ্যা। পরীক্ষাটার key উপরের "উৎস পরীক্ষার key" উদাহরণে থাকলে প্রতিটি প্রশ্নে @source: দাও; না থাকলে দিও না। পুরো উত্তর একটা code block-এ দাও।`,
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
          <select aria-label={t('className')} value={classId} onChange={(e) => { setClassId(Number(e.target.value)); setSubjectId(0); }}>
            {usable.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
          {passages && (
            <select aria-label={t('subjectName')} value={subject?.id ?? 0} onChange={(e) => { setSubjectId(Number(e.target.value)); setTopicId(0); }}>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {passages && (
            <select aria-label={t('subjectTopics')} value={topicId} onChange={(e) => setTopicId(Number(e.target.value))}>
              <option value={0}>{t('ocrTopicFind')}</option>
              {subject?.topics.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <span className="muted small">{t(passages ? 'passageOcrHint' : 'ocrHint')}</span>
        </div>
        <div className="ocr-drop" onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>+ {t('ocrAddPhotos')}</button>
          <button type="button" className="btn ghost" onClick={pasteButton}>📋 {t('ocrPaste')}</button>
          <span className="muted small">{t('ocrDropHint')}</span>
          <input ref={fileInput} type="file" accept="image/*" multiple hidden
            onChange={(e) => { addFiles(e.target.files ?? []); e.target.value = ''; }} />
        </div>
        {pasteNote && <div className="notice info small">{pasteNote}</div>}
        {photos.length > 0 && (
          <div className="notice info small ocr-part-tip">{t('ocrPartTip')}</div>
        )}
        {photos.length > 0 && (
          <ul className="ocr-photos">
            {photos.map((p, i) => (
              <li key={p.id} className="ocr-photo">
                <button type="button" className="ocr-thumb" title={t('ocrSelectPart')} onClick={() => setEditing(p.id)}>
                  <img src={p.preview ?? p.url} alt={t('ocrPhotoN', { n: num(i + 1) })}
                    style={p.preview ? undefined : { transform: `rotate(${p.rotate}deg)` }} />
                  {p.corners && <span className="badge ocr-part-badge">{t('ocrPartChosen')}</span>}
                </button>
                <div className="ocr-photo-tools">
                  <button type="button" className="btn small ocr-part-button" onClick={() => setEditing(p.id)}>
                    ✂ {p.corners ? t('ocrChangePart') : t('ocrChoosePart')}
                  </button>
                  <button type="button" className="btn ghost small" aria-label={t('ocrRotate')} title={t('ocrRotate')}
                    onClick={() => setPhoto(p.id, { rotate: ((p.rotate + 90) % 360) as Photo['rotate'], corners: null, preview: null })}>↻</button>
                  <button type="button" className="btn ghost small" title={t('ocrPreviewTitle')} onClick={() => setPreviewing(p.id)}>
                    👁 {t('ocrPreview')}
                  </button>
                  <button type="button" className="btn ghost small" title={t('ocrAnotherPart')}
                    onClick={() => setPhotos(photos.flatMap((x) => (x.id === p.id
                      ? [x, { ...x, id: newId(), url: URL.createObjectURL(x.file), corners: null, preview: null }] : [x])))}>⧉</button>
                  <label className="check small">
                    <input type="checkbox" checked={p.enhance}
                      onChange={() => setPhoto(p.id, { enhance: !p.enhance })} />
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
          {photos.length > 0 && !progress && (
            <button type="button" className="btn ghost" onClick={() => { photos.forEach((p) => URL.revokeObjectURL(p.url)); setPhotos([]); }}>
              {t('ocrClearPhotos')}
            </button>
          )}
          {progress && <span className="muted small ocr-progress">{progress}</span>}
        </div>
        {error && <div className="notice error">{error}</div>}
      </div>
      {previewPhoto && (
        <OcrPreview file={previewPhoto.file} onClose={() => setPreviewing(null)}
          options={{ rotate: previewPhoto.rotate, enhance: previewPhoto.enhance, corners: previewPhoto.corners }}
          onEnhance={(enhance) => setPhoto(previewPhoto.id, { enhance })} />
      )}
      {editingPhoto && (
        <OcrPhotoEditor file={editingPhoto.file} rotate={editingPhoto.rotate} corners={editingPhoto.corners}
          onCancel={() => setEditing(null)}
          onDone={(corners, preview) => { setPhoto(editingPhoto.id, { corners, preview }); setEditing(null); }} />
      )}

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
              {(passages ? [batchClass?.name, batchSubject?.name] : [batchClass?.name, batch.info.post && `Post: ${batch.info.post}`,
                batch.info.jobId && `Job ID: ${batch.info.jobId}`, batch.info.marks && `Marks: ${batch.info.marks}`, batch.info.time])
                .filter(Boolean).join(' · ')}
              {' · '}{t('ocrQuestionsN', { n: num(batch.questions.length) })}
            </p>
            <div className="actions">
              <button type="button" className="btn primary" disabled={!batch.questions.length || !batchClass}
                onClick={() => batchClass && onToMarkup(markupOf(batch))}>{t('ocrToMarkup')}</button>
              <button type="button" className="btn" disabled={!batch.questions.length} onClick={forAi}>
                {copied ? t('guideCopiedShort') : t('ocrCopyForAi')}
              </button>
            </div>
            <small className="muted">{t(passages ? 'passageOcrNextHint' : 'ocrNextHint')}</small>
          </div>

          <ol className="ocr-questions">
            {batch.questions.map((q, i) => (
              <li key={q.id} className="card ocr-question">
                <div className="ocr-question-head">
                  {passages ? (
                    <select aria-label={t('subjectTopics')} value={q.topic ?? ''}
                      onChange={(e) => setQuestions(batch.questions.map((x) => (x.id === q.id ? { ...x, topic: e.target.value } : x)))}>
                      <option value="">{t('ocrTopicNone')}</option>
                      {batchSubject?.topics.map((x) => <option key={x.id} value={x.name}>{x.name}</option>)}
                    </select>
                  ) : (
                    <>
                      <label className="ocr-number">
                        <span className="muted small">{t('ocrNumber')}</span>
                        <input type="text" value={q.number} size={3}
                          onChange={(e) => setQuestions(batch.questions.map((x) => (x.id === q.id ? { ...x, number: e.target.value } : x)))} />
                      </label>
                      {q.marks && <span className="badge">{t('ocrMarks', { v: q.marks })}</span>}
                      {q.section && <span className="muted small ocr-section">{q.section}</span>}
                    </>
                  )}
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
