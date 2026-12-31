import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageTextArea } from '../../imageField';
import type { BankSource, BankTopic, ClassNode, DraftCheck, DraftRow } from '../../../shared/types';
import { api } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { MultiSelect, type Placement, PlacementSelect } from '../../components';
import { useConfirm } from '../../confirm';
import { OcrTab } from './OcrTab';
import { FormatArea } from '../../formatBar';
import { useI18n } from '../../i18n';
import { findMarkupIssues } from '../../markup';
import { guideFor, type GuideKind, guideWithNames, placeOf, profileOf } from '../../markupGuide';
import { brokenMath, InlineText, QuestionText } from '../../questionText';
import { type MarkupWarning, parseMarkup, toMarkup } from '../../questionMarkup';
import { navigate } from '../../router';

// Admins add questions here by writing markup or filling a form. Both become rows of named cells (like Excel
// rows); Preview shows each question as the site will, with what saving would do, and Save adds the good ones
// straight to the bank. Names must already exist on the site (src/worker/drafts.ts).

type Draft = { rowNumber: number; line?: number; cells: Record<string, string>; warnings: MarkupWarning[] };

const MARKUP_KEY = 'examghor.addq.markup';
// v2: older drafts kept cards of questions already in the bank.
const FORM_KEY = 'examghor.addq.form.v2';
const CHECK_BATCH = 50;
const SAVE_BATCH = 25;
const LATIN = 'abcdefgh';
const BANGLA_TEXT = /[ঀ-৿]/;

function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The draft then lives only while the page is open.
  }
}

export function AddTabs({ active }: { active: 'markup' | 'form' | 'excel' | 'ocr' }) {
  const { t } = useI18n();
  const tabs = [['markup', '#/bank/add'], ['form', '#/bank/add?tab=form'], ['excel', '#/bank/imports'], ['ocr', '#/bank/add?tab=ocr']] as const;
  return (
    <nav className="tabs add-tabs">
      {tabs.map(([key, href]) => (
        <a key={key} href={href} className={active === key ? 'tab on' : 'tab'}>
          {t(key === 'markup' ? 'addTabMarkup' : key === 'form' ? 'addTabForm' : key === 'ocr' ? 'addTabOcr' : 'addTabExcel')}
        </a>
      ))}
    </nav>
  );
}

export function AddQuestionsPage({ query }: { query: URLSearchParams }) {
  const { t } = useI18n();
  const tab = query.get('tab') === 'form' ? 'form' : query.get('tab') === 'ocr' ? 'ocr' : 'markup';
  const ask = useConfirm();
  // Source exams go into the Govt IT guide; the page works without them.
  const { data, error, reload } = useLoad(() => Promise.all([api.bank.classes(), api.bank.topics(), api.bank.sources().catch(() => [])]));
  const [markup, setMarkup] = useState(() => stored(MARKUP_KEY, ''));
  const [form, setForm] = useState<FormState>(() => { const f = stored(FORM_KEY, emptyForm()); return { ...f, cards: withCard(f.cards) }; });
  useEffect(() => store(MARKUP_KEY, markup), [markup]);
  useEffect(() => store(FORM_KEY, form), [form]);

  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, topics, sources] = data;

  return (
    <section className="add-questions">
      <div className="page-head">
        <div>
          <h1>{t('navAddQuestions')}</h1>
          <p className="muted small">{t(tab === 'form' ? 'formHint' : tab === 'ocr' ? 'ocrPageHint' : 'markupHint')}</p>
        </div>
      </div>
      <AddTabs active={tab} />
      {tab === 'ocr'
        ? <OcrTab classes={classes} topics={topics} sources={sources} onToMarkup={async (text) => {
            if (markup.trim() && !await ask({ message: t('replaceConfirm', { v: t('addTabMarkup') }) })) return;
            // The markup tab opens on written questions of the class the text names.
            store(KIND_KEY, 'written');
            const named = classes.find((k) => text.startsWith(`@class: ${k.name}\n`));
            if (named) store(CLASS_KEY, named.id);
            setMarkup(text);
            navigate('/bank/add');
          }} />
        : tab === 'markup'
        ? <MarkupTab text={markup} onText={setMarkup} classes={classes} topics={topics} sources={sources}
            onToForm={(next) => { setForm(next); navigate('/bank/add', { tab: 'form' }); }} formEmpty={formBlank(form)} />
        : <FormTab form={form} onForm={setForm} classes={classes} topics={topics}
            onToMarkup={(text) => { setMarkup(text); navigate('/bank/add'); }} markupEmpty={!markup.trim()} />}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Markup

const SAMPLE = `@class: Class 11
@subject: হিসাববিজ্ঞান ১ম পত্র
@chapter: ৪র্থ অধ্যায়: রেওয়ামিল (Trial Balance)

১. রেওয়ামিল কী? (ঢাকা বোর্ড ২০২৩)
ক) একটি খতিয়ান হিসাব
খ) খতিয়ানের উদ্বৃত্তগুলোর একটি তালিকা
গ) একটি প্রাথমিক বই
ঘ) চূড়ান্ত হিসাবের অংশ
উত্তর: খ
ব্যাখ্যা: খতিয়ানের জেরগুলোর গাণিতিক শুদ্ধতা যাচাইয়ের জন্য নির্দিষ্ট তারিখে তৈরি করা তালিকাই রেওয়ামিল।

২. রেওয়ামিল কেন তৈরি করা হয়?
উত্তর:
রেওয়ামিল তৈরির প্রধান উদ্দেশ্যগুলো হলো:
- খতিয়ানের গাণিতিক শুদ্ধতা যাচাই করা
- চূড়ান্ত হিসাব তৈরির ভিত্তি পাওয়া
ব্যাখ্যা: ডেবিট আর ক্রেডিটের যোগফল সমান হলে হিসাব গাণিতিকভাবে শুদ্ধ ধরা হয়।
`;

// The kind of question the markup tab is for: it picks the guide copied for the AI tool and how the text is read.
const KIND_KEY = 'examghor.addq.kind';
const CLASS_KEY = 'examghor.addq.class';
function savedKind(): GuideKind {
  try {
    const value = localStorage.getItem(KIND_KEY);
    return value === 'written' || value === '"written"' ? 'written' : 'mcq';
  } catch {
    return 'mcq';
  }
}

const WRITTEN_SAMPLE = `@class: Class 11
@subject: হিসাববিজ্ঞান ১ম পত্র
@chapter: ৪র্থ অধ্যায়: রেওয়ামিল (Trial Balance)
@type: লিখিত

১. রেওয়ামিল কেন তৈরি করা হয়?
উত্তর:
রেওয়ামিল তৈরির প্রধান উদ্দেশ্যগুলো হলো:
- খতিয়ানের গাণিতিক শুদ্ধতা যাচাই করা
- চূড়ান্ত হিসাব তৈরির ভিত্তি পাওয়া
ব্যাখ্যা: ডেবিট আর ক্রেডিটের যোগফল সমান হলে হিসাব গাণিতিকভাবে শুদ্ধ ধরা হয়।
`;

const GOVT_SAMPLE = `@class: Govt IT Exam
@subject: Computer Networks

1. Which layer of the OSI model is responsible for routing?
A) Data Link
B) Network
C) Transport
D) Session
Answer: B
Explanation: The Network layer (Layer 3) chooses paths between networks using logical (IP) addresses.
`;

const GOVT_WRITTEN_SAMPLE = `@class: Govt IT Exam
@subject: Computer Networks
@type: লিখিত

1. Differentiate between TCP and UDP.
Answer:
| Point | TCP | UDP |
|---|---|---|
| Connection | Connection-oriented | Connectionless |
| Reliability | Guaranteed delivery | No guarantee |
Explanation: A table is the quickest way to score full marks in "differentiate" questions.
`;

function MarkupTab({ text, onText, classes, topics, sources, onToForm, formEmpty }: {
  text: string;
  onText: (text: string) => void;
  classes: ClassNode[];
  topics: BankTopic[];
  sources: BankSource[];
  onToForm: (form: FormState) => void;
  formEmpty: boolean;
}) {
  const { t } = useI18n();
  const ask = useConfirm();
  const area = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState<{ id: number; drafts: Draft[]; stray: number[] } | null>(null);
  const [copied, setCopied] = useState(false);
  const [kind, setKind] = useState<GuideKind>(savedKind);
  const chooseKind = (next: GuideKind) => {
    setKind(next);
    setPreview(null);
    try {
      localStorage.setItem(KIND_KEY, next);
    } catch {
      // The choice still holds on this page.
    }
  };
  // The class the questions are for: it picks the guide (Govt IT Exam has its own) and fills in @class.
  const [classId, setClassId] = useState<number>(() => {
    const saved = Number(stored(CLASS_KEY, 0));
    return classes.some((k) => k.id === saved) ? saved : classes[0]?.id ?? 0;
  });
  const klass = classes.find((k) => k.id === classId);
  const profile = profileOf(klass?.name);
  const chooseClass = (id: number) => {
    setClassId(id);
    setPreview(null);
    store(CLASS_KEY, id);
  };
  const parse = () => parseMarkup(text, { className: klass?.name, ...(kind === 'written' ? { type: 'written' as const } : {}) });
  const sample = profile === 'govt-it'
    ? (kind === 'written' ? GOVT_WRITTEN_SAMPLE : GOVT_SAMPLE)
    : (kind === 'written' ? WRITTEN_SAMPLE : SAMPLE);

  const show = () => {
    const parsed = parse();
    setPreview({
      id: Date.now(),
      drafts: parsed.questions.map((q) => ({ rowNumber: q.rowNumber, line: q.line, cells: q.cells, warnings: q.warnings })),
      stray: parsed.strayLines,
    });
  };

  const goToLine = (line: number) => {
    const el = area.current;
    if (!el) return;
    const at = text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(at, at);
    // Rough scroll: lines are about the same height.
    el.scrollTop = Math.max(0, (line - 3) * (el.scrollHeight / Math.max(1, text.split('\n').length)));
  };

  const copyGuide = async () => {
    try {
      await navigator.clipboard.writeText(guideWithNames(classes, topics, kind, classId, sources));
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch {
      setCopied(false);
    }
  };

  const toForm = async () => {
    if (!formEmpty && !await ask({ message: t('replaceConfirm', { v: t('addTabForm') }) })) return;
    onToForm(formFromDrafts(parse().questions.map((q) => q.cells), classes, topics));
  };

  return (
    <div className="markup-tab">
      <div className="markup-kind">
        {classes.length > 1 && (
          <select aria-label={t('className')} value={classId} onChange={(e) => chooseClass(Number(e.target.value))}>
            {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        )}
        <span className="muted small">{t('markupKind')}</span>
        <div className="segmented">
          {(['mcq', 'written'] as const).map((k) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => chooseKind(k)}>
              {t(k === 'mcq' ? 'typeMcq' : 'typeWritten')}
            </button>
          ))}
        </div>
        <small className="muted">
          {t(kind === 'mcq' ? 'markupKindMcqHint' : 'markupKindWrittenHint')}{' '}
          {t(profile === 'govt-it' ? 'markupGuideGovt' : 'markupGuideAcademic', { v: klass?.name ?? '' })}
        </small>
      </div>
      <div className="toolbar markup-actions">
        <button type="button" className="btn small" onClick={copyGuide}>{t(kind === 'mcq' ? 'markupCopyGuideMcq' : 'markupCopyGuideWritten')}</button>
        {!text.trim() && <button type="button" className="btn ghost small" onClick={() => onText(sample)}>{t('markupSample')}</button>}
        {text.trim() && <button type="button" className="btn ghost small" onClick={toForm}>{t('markupToForm')}</button>}
        {text.trim() && (
          <button type="button" className="btn ghost small danger"
            onClick={async () => { if (await ask({ message: t('markupClearConfirm'), tone: 'danger' })) { onText(''); setPreview(null); } }}>
            {t('markupClear')}
          </button>
        )}
      </div>
      {copied && <div className="notice info">{t('markupGuideCopied')}</div>}
      <details className="markup-rules">
        <summary>{t('markupRules')}</summary>
        <div className="guide-copy">
          <button type="button" className="btn small" onClick={copyGuide}>
            {copied ? t('guideCopiedShort') : t(kind === 'mcq' ? 'markupCopyGuideMcq' : 'markupCopyGuideWritten')}
          </button>
        </div>
        <pre>{guideFor(kind, profile, placeOf(klass, profile))}</pre>
      </details>
      <FormatArea>
        <textarea ref={area} className="markup-input" rows={18} spellCheck={false} value={text}
          placeholder={sample} onChange={(e) => { onText(e.target.value); setPreview(null); }} />
      </FormatArea>
      <div className="actions">
        <button type="button" className="btn primary" disabled={!text.trim()} onClick={show}>{t('preview')}</button>
      </div>
      {preview && (
        <>
          {preview.stray.length > 0 && (
            <div className="notice info">{t('markupStray', { v: preview.stray.slice(0, 12).join(', ') + (preview.stray.length > 12 ? '…' : '') })}</div>
          )}
          {preview.drafts.length === 0
            ? <div className="notice error">{t('markupNone')}</div>
            : <DraftPreview key={preview.id} drafts={preview.drafts} onGoToLine={goToLine}
                onReplace={(from, to) => { onText(text.split(from).join(to)); setPreview(null); }} />}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Form

type FormCard = {
  id: string;
  type: 'mcq' | 'written';
  prompt: string;
  options: string[];
  correct: number;
  answer: string;
  explanation: string;
  tagIds: number[];
  // null: the chapter chosen at the top.
  chapterId: number | null;
  more: boolean;
};
type FormState = { placement: Placement; tagIds: number[]; cards: FormCard[] };

const newId = () => Math.random().toString(36).slice(2);
const newCard = (): FormCard => ({
  id: newId(), type: 'mcq', prompt: '', options: ['', '', '', ''], correct: -1, answer: '', explanation: '',
  tagIds: [], chapterId: null, more: false,
});
// The form always shows at least one question; "+" adds more.
const withCard = (cards: FormCard[]) => (cards.length ? cards : [newCard()]);
const emptyForm = (): FormState => ({ placement: { classId: null, subjectId: null, chapterId: null }, tagIds: [], cards: [newCard()] });
const cardBlank = (c: FormCard) => !c.prompt.trim() && !c.answer.trim() && !c.explanation.trim() && c.options.every((o) => !o.trim());
const formBlank = (form: FormState) => form.cards.every(cardBlank);

/** The form's questions as rows of cells, the same as markup gives. */
function formDrafts(form: FormState, classes: ClassNode[], topics: BankTopic[]): Draft[] {
  const klass = classes.find((k) => k.id === form.placement.classId);
  const subject = klass?.subjects.find((s) => s.id === form.placement.subjectId);
  const slugOf = (id: number) => topics.find((x) => x.id === id)?.slug;
  return form.cards.map((card, i) => {
    const chapter = subject?.chapters.find((h) => h.id === (card.chapterId ?? form.placement.chapterId));
    const cells: Record<string, string> = { question: card.prompt.trim(), explanation: card.explanation.trim() };
    if (klass) cells.class = klass.name;
    if (subject) cells.subject = subject.name;
    if (chapter) cells.chapter = chapter.name;
    const tags = [...new Set([...form.tagIds, ...card.tagIds])].map(slugOf).filter(Boolean);
    if (tags.length) cells.tags = tags.join(', ');
    if (card.type === 'mcq') {
      const options = card.options.map((o) => o.trim()).filter(Boolean);
      options.forEach((o, k) => { cells[`option_${LATIN[k]}`] = o; });
      const correct = card.options[card.correct]?.trim();
      if (correct) cells.answer = correct;
      cells.type = 'mcq';
    } else {
      cells.type = 'written';
      if (card.answer.trim()) cells.answer = card.answer.trim();
    }
    return { rowNumber: i + 1, cells, warnings: [] };
  });
}

/** Questions read from markup, as the form's cards; names the site does not have are left empty. */
function formFromDrafts(rows: Record<string, string>[], classes: ClassNode[], topics: BankTopic[]): FormState {
  const same = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
  const first = rows[0] ?? {};
  const klass = classes.find((k) => same(k.name, first.class));
  const subject = klass?.subjects.find((s) => same(s.name, first.subject));
  const chapterOf = (name?: string) => subject?.chapters.find((h) => same(h.name, name))?.id ?? null;
  const topChapter = chapterOf(first.chapter);
  const tagIds = (value?: string) => (value ?? '').split(',').map((v) => v.trim()).filter(Boolean)
    .map((v) => topics.find((x) => same(x.slug, v) || same(x.name, v))?.id).filter((id): id is number => id !== undefined);
  return {
    placement: { classId: klass?.id ?? null, subjectId: subject?.id ?? null, chapterId: topChapter },
    tagIds: [],
    cards: withCard(rows.map((r) => {
      const options = LATIN.split('').map((l) => r[`option_${l}`]).filter((o): o is string => Boolean(o));
      const chapter = chapterOf(r.chapter);
      return {
        ...newCard(),
        type: options.length || r.type === 'mcq' ? 'mcq' : 'written',
        prompt: r.question ?? '',
        options: options.length ? options : ['', '', '', ''],
        correct: options.indexOf(r.answer ?? ''),
        answer: options.length ? '' : r.answer ?? '',
        explanation: r.explanation ?? '',
        tagIds: tagIds(r.tags),
        chapterId: chapter !== topChapter ? chapter : null,
      };
    })),
  };
}

function FormTab({ form, onForm, classes, topics, onToMarkup, markupEmpty }: {
  form: FormState;
  onForm: (form: FormState) => void;
  classes: ClassNode[];
  topics: BankTopic[];
  onToMarkup: (text: string) => void;
  markupEmpty: boolean;
}) {
  const { t } = useI18n();
  const ask = useConfirm();
  const [preview, setPreview] = useState<{ id: number; drafts: Draft[] } | null>(null);
  const tagItems = useMemo(() => topics.map((x) => ({ id: x.id, label: `${x.name} (${x.slug})` })), [topics]);
  const subject = classes.find((k) => k.id === form.placement.classId)?.subjects.find((s) => s.id === form.placement.subjectId);
  const focusNext = useRef<string | null>(null);

  const change = (next: FormState) => {
    onForm(next);
    setPreview(null);
  };
  const setCard = (id: string, patch: Partial<FormCard>) =>
    change({ ...form, cards: form.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const addCard = (after?: string) => {
    const card = newCard();
    focusNext.current = `prompt-${card.id}`;
    const at = after ? form.cards.findIndex((c) => c.id === after) + 1 : form.cards.length;
    change({ ...form, cards: [...form.cards.slice(0, at), card, ...form.cards.slice(at)] });
  };
  const move = (index: number, by: number) => {
    const cards = [...form.cards];
    const [card] = cards.splice(index, 1);
    cards.splice(index + by, 0, card);
    change({ ...form, cards });
  };

  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const toMarkupTab = async () => {
    if (!markupEmpty && !await ask({ message: t('replaceConfirm', { v: t('addTabMarkup') }) })) return;
    onToMarkup(toMarkup(formDrafts(form, classes, topics).map((d) => d.cells)));
  };

  return (
    <div className="form-tab">
      <div className="card form-card form-shared">
        <h2>{t('formHeader')}</h2>
        <PlacementSelect classes={classes} value={form.placement} onChange={(placement) => change({ ...form, placement })} />
        <MultiSelect label={t('formTags')} allLabel={t('formNoTags')} searchLabel={t('search')} items={tagItems}
          selected={form.tagIds} onChange={(tagIds) => change({ ...form, tagIds })} />
      </div>

      <FormatArea>
      <ol className="form-cards">
        {form.cards.map((card, index) => (
          <li key={card.id} className="card form-question"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addCard(card.id); } }}>
            <div className="form-question-head">
              <strong>{t('formQuestion', { n: index + 1 })}</strong>
              <div className="segmented">
                <button type="button" className={card.type === 'mcq' ? 'on' : ''} onClick={() => setCard(card.id, { type: 'mcq' })}>{t('formMcq')}</button>
                <button type="button" className={card.type === 'written' ? 'on' : ''} onClick={() => setCard(card.id, { type: 'written' })}>{t('formWritten')}</button>
              </div>
              <span className="spacer" />
              <button type="button" className="btn ghost small" disabled={index === 0} onClick={() => move(index, -1)} aria-label="up">↑</button>
              <button type="button" className="btn ghost small" disabled={index === form.cards.length - 1} onClick={() => move(index, 1)} aria-label="down">↓</button>
              <button type="button" className="btn ghost small"
                onClick={() => change({ ...form, cards: [...form.cards.slice(0, index + 1), { ...card, id: newId() }, ...form.cards.slice(index + 1)] })}>
                {t('formDuplicate')}
              </button>
              <button type="button" className="btn ghost small danger" onClick={() => change({ ...form, cards: withCard(form.cards.filter((c) => c.id !== card.id)) })}>
                {t('formRemove')}
              </button>
            </div>
            <div className="field">
              <span>{t('formPrompt')}</span>
              <ImageTextArea id={`prompt-${card.id}`} aria-label={t('formPrompt')} rows={card.type === 'written' ? 5 : 3} value={card.prompt}
                onChange={(v) => setCard(card.id, { prompt: v })} />
            </div>
            {card.type === 'mcq' ? (
              <div className="field">
                <span>{t('formOptions')}</span>
                {card.options.map((option, k) => (
                  <div key={k} className={k === card.correct ? 'form-option correct' : 'form-option'}>
                    <input type="radio" name={`correct-${card.id}`} checked={k === card.correct} aria-label={t('formCorrect')}
                      onChange={() => setCard(card.id, { correct: k })} />
                    <span className="draft-label">{(BANGLA_TEXT.test(card.prompt) ? 'কখগঘঙচছজ' : 'ABCDEFGH')[k]})</span>
                    <input id={`option-${card.id}-${k}`} type="text" value={option}
                      onChange={(e) => setCard(card.id, { options: card.options.map((o, j) => (j === k ? e.target.value : o)) })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && k === card.options.length - 1 && card.options.length < 8) {
                          e.preventDefault();
                          focusNext.current = `option-${card.id}-${k + 1}`;
                          setCard(card.id, { options: [...card.options, ''] });
                        }
                      }} />
                    <button type="button" className="btn ghost small" disabled={card.options.length <= 2} aria-label={t('formRemove')}
                      onClick={() => setCard(card.id, {
                        options: card.options.filter((_, j) => j !== k),
                        correct: card.correct === k ? -1 : card.correct > k ? card.correct - 1 : card.correct,
                      })}>✕</button>
                  </div>
                ))}
                {card.options.length < 8 && (
                  <button type="button" className="btn ghost small" onClick={() => setCard(card.id, { options: [...card.options, ''] })}>{t('formAddOption')}</button>
                )}
                {card.correct < 0 && card.prompt.trim() && <p className="issue bad small">{t('formNoCorrect')}</p>}
              </div>
            ) : (
              <div className="field">
                <span>{t('answer')}</span>
                <ImageTextArea aria-label={t('answer')} rows={8} value={card.answer} onChange={(v) => setCard(card.id, { answer: v })} />
              </div>
            )}
            <div className="field">
              <span>{t('explanation')}</span>
              <ImageTextArea aria-label={t('explanation')} rows={2} value={card.explanation}
                onChange={(v) => setCard(card.id, { explanation: v })} />
            </div>
            <button type="button" className="btn ghost small" onClick={() => setCard(card.id, { more: !card.more })}>
              {card.more ? '▾' : '▸'} {t('formMore')}
            </button>
            {card.more && (
              <div className="row form-more">
                <label className="field">
                  <span>{t('formChapterOverride')}</span>
                  <select value={card.chapterId ?? ''} disabled={!subject}
                    onChange={(e) => setCard(card.id, { chapterId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">{t('formSameAsAbove')}</option>
                    {subject?.chapters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                  </select>
                </label>
                <MultiSelect label={t('formTags')} allLabel={t('formNoTags')} searchLabel={t('search')} items={tagItems}
                  selected={card.tagIds} onChange={(tagIds) => setCard(card.id, { tagIds })} />
              </div>
            )}
          </li>
        ))}
      </ol>
      </FormatArea>
      <div className="actions form-actions">
        <button type="button" className="btn" onClick={() => addCard()}>{t('formAddQuestion')}</button>
        <span className="muted small">{t('formKeys')}</span>
        <span className="spacer" />
        {!formBlank(form) && <button type="button" className="btn ghost small" onClick={toMarkupTab}>{t('formToMarkup')}</button>}
        {!formBlank(form) && (
          <button type="button" className="btn ghost small danger"
            onClick={async () => { if (await ask({ message: t('markupClearConfirm'), tone: 'danger' })) change({ ...form, cards: [newCard()] }); }}>
            {t('markupClear')}
          </button>
        )}
        <button type="button" className="btn primary" disabled={formBlank(form)}
          onClick={() => setPreview({ id: Date.now(), drafts: formDrafts(form, classes, topics) })}>
          {t('preview')}
        </button>
      </div>
      {preview && (
        <DraftPreview key={preview.id} drafts={preview.drafts}
          onSaved={(rowNumbers) => onForm({ ...form, cards: withCard(form.cards.filter((_, i) => !rowNumbers.includes(i + 1))) })} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Preview and save, shared by both

type Status = 'ok' | 'duplicate' | 'repeat' | 'bad' | 'saved';

/** A draft is written when it says so, or has no options. */
const draftIsWritten = (cells: Record<string, string>) =>
  ['written', 'w', 'লিখিত'].includes((cells.type ?? '').trim().toLowerCase())
  || (!cells.type && !LATIN.split('').some((l) => cells[`option_${l}`]));

function DraftPreview({ drafts, onGoToLine, onReplace, onSaved }: {
  drafts: Draft[];
  onGoToLine?: (line: number) => void;
  onReplace?: (from: string, to: string) => void;
  onSaved?: (rowNumbers: number[]) => void;
}) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const [checks, setChecks] = useState<Map<number, DraftCheck> | null>(null);
  // Equations that would show wrong, for each draft.
  const [broken, setBroken] = useState<Map<number, string[]>>(new Map());
  const [failed, setFailed] = useState(false);
  const [left, setLeft] = useState<Set<number>>(new Set());
  const [saved, setSaved] = useState<Map<number, number>>(new Map());
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean; link?: boolean } | null>(null);
  // Show all drafts, or only the MCQs or the written ones.
  const [typeFilter, setTypeFilter] = useState<'all' | 'mcq' | 'written'>('all');

  // What the server says about each draft, in batches.
  useEffect(() => {
    let live = true;
    (async () => {
      const math = new Map<number, string[]>();
      for (const d of drafts) math.set(d.rowNumber, await brokenMath(Object.values(d.cells)));
      if (live) setBroken(math);
      const found = new Map<number, DraftCheck>();
      for (let i = 0; i < drafts.length; i += CHECK_BATCH) {
        const rows: DraftRow[] = drafts.slice(i, i + CHECK_BATCH).map((d) => ({ rowNumber: d.rowNumber, cells: d.cells }));
        for (const check of await api.bank.checkDrafts(rows)) found.set(check.rowNumber, check);
      }
      if (live) setChecks(found);
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [drafts]);

  const view = useMemo(() => {
    if (!checks) return null;
    const firstWith = new Map<string, number>();
    return drafts.map((d) => {
      const check = checks.get(d.rowNumber);
      const texts = Object.entries(d.cells).filter(([k]) => k === 'question' || k === 'answer' || k === 'explanation' || k.startsWith('option_')).map(([, v]) => v);
      const markup = findMarkupIssues(texts);
      const blockingNotes = (check?.notes ?? []).filter((n) => n.code !== 'unknown_type');
      const math = broken.get(d.rowNumber) ?? [];
      const errors = (check?.problems.length ?? 0) + blockingNotes.length + (markup.block ? 1 : 0) + math.length;
      let repeatOf: number | undefined;
      for (const h of check?.hashes ?? []) {
        if (firstWith.has(h)) repeatOf ??= firstWith.get(h);
        else firstWith.set(h, d.rowNumber);
      }
      const status: Status = saved.has(d.rowNumber) ? 'saved'
        : errors ? 'bad' : check?.duplicateOf ? 'duplicate' : repeatOf ? 'repeat' : 'ok';
      const warns = d.warnings.length + (check?.notes.some((n) => n.code === 'unknown_type') ? 1 : 0)
        + (!markup.block && markup.snippets.length ? 1 : 0);
      return { draft: d, check, markup, math, blockingNotes, status, repeatOf, warns };
    });
  }, [checks, broken, drafts, saved]);

  if (failed) return <div className="notice error">{t('genericError')}</div>;
  if (!view) return <div className="notice info">{t('previewChecking')}</div>;

  const savable = view.filter((v) => v.status === 'ok' && !left.has(v.draft.rowNumber));
  const count = (s: Status) => view.filter((v) => v.status === s).length;
  const bad = count('bad') + count('duplicate') + count('repeat');

  const save = async () => {
    if (bad > 0 && !await ask({ message: t('draftsSaveConfirm', { n: savable.length, bad }) })) return;
    setSaving(true);
    setMessage(null);
    const done = new Map(saved);
    try {
      for (let i = 0; i < savable.length; i += SAVE_BATCH) {
        const rows = savable.slice(i, i + SAVE_BATCH).map((v) => ({ rowNumber: v.draft.rowNumber, cells: v.draft.cells }));
        const result = await api.bank.saveDrafts(rows);
        for (const s of result.saved) done.set(s.rowNumber, s.questionId);
        setSaved(new Map(done));
      }
      setMessage({ text: t('draftsSaved', { n: done.size - saved.size }), link: true });
      // Questions already in the bank are dropped along with the saved ones.
      onSaved?.([...done.keys(), ...view.filter((v) => v.status === 'duplicate').map((v) => v.draft.rowNumber)]);
    } catch {
      setMessage({ text: t('draftsSaveFailed', { n: done.size - saved.size }), bad: true });
    }
    setSaving(false);
  };

  const label = (cells: Record<string, string>, k: number) => (BANGLA_TEXT.test(cells.question ?? '') ? 'কখগঘঙচছজ' : 'ABCDEFGH')[k];
  const typeOf = (v: (typeof view)[number]) => (draftIsWritten(v.draft.cells) ? 'written' : 'mcq');
  const writtenCount = view.filter((v) => typeOf(v) === 'written').length;
  const shown = typeFilter === 'all' ? view : view.filter((v) => typeOf(v) === typeFilter);

  return (
    <div className="draft-preview">
      <div className="card draft-summary">
        <span>
          {t('draftsSummary', { ok: count('ok'), dup: count('duplicate') + count('repeat'), bad: count('bad'), warn: view.filter((v) => v.warns).length })}
          {count('saved') > 0 && ` · ${t('draftsSavedN', { n: count('saved') })}`}
        </span>
        <button type="button" className="btn primary" disabled={saving || savable.length === 0} onClick={save}>
          {saving ? t('draftsSaving') : t('draftsSave', { n: savable.length })}
        </button>
      </div>
      {message && (
        <div className={message.bad ? 'notice error' : 'notice info'}>
          {message.text}{' '}
          {message.link && <a href="#/bank/questions">{t('draftsSeeQuestions')}</a>}
        </div>
      )}
      {writtenCount > 0 && writtenCount < view.length && (
        <div className="segmented draft-type-filter">
          {(['all', 'mcq', 'written'] as const).map((f) => (
            <button key={f} type="button" className={typeFilter === f ? 'on' : ''} onClick={() => setTypeFilter(f)}>
              {t(f === 'all' ? 'showAll' : f === 'mcq' ? 'typeMcq' : 'typeWritten')}
              {' '}({num(f === 'all' ? view.length : f === 'written' ? writtenCount : view.length - writtenCount)})
            </button>
          ))}
        </div>
      )}
      <ol className="draft-list">
        {shown.map(({ draft, check, markup, math, blockingNotes, status, repeatOf }) => {
          const { cells } = draft;
          const options = LATIN.split('').map((l) => cells[`option_${l}`]).filter(Boolean);
          const tags = (cells.tags ?? '').split(',').map((x) => x.trim()).filter(Boolean);
          return (
            <li key={draft.rowNumber} className={`card draft-card status-${status}`}>
              <div className="draft-head">
                <strong>{num(draft.rowNumber)}.</strong>
                {draft.line && onGoToLine && (
                  <button type="button" className="btn ghost small" onClick={() => onGoToLine(draft.line!)}>{t('draftLine', { n: draft.line })}</button>
                )}
                <span className={`badge draft-status ${status}`}>
                  {status === 'ok' ? t('draftStatusOk')
                    : status === 'saved' ? t('draftStatusSaved')
                    // An id, so a plain number rather than one with thousands separators.
                    : status === 'duplicate' ? t('draftStatusDup', { v: String(check!.duplicateOf) })
                    : status === 'repeat' ? t('draftStatusRepeat', { v: repeatOf! })
                    : t('draftStatusBad')}
                </span>
                {draftIsWritten(cells) && <span className="badge written-tag">{t('typeWritten')}</span>}
                <span className="spacer" />
                {status === 'ok' && (
                  <label className="check small">
                    <input type="checkbox" checked={!left.has(draft.rowNumber)}
                      onChange={() => { const next = new Set(left); if (next.has(draft.rowNumber)) next.delete(draft.rowNumber); else next.add(draft.rowNumber); setLeft(next); }} />
                    {t('draftInclude')}
                  </label>
                )}
              </div>
              <p className="muted small draft-place">
                {[cells.class, cells.subject, cells.chapter].filter(Boolean).join(' › ') || t('draftNoPlacement')}
                {tags.map((tag) => <span key={tag} className="chip">{tag}</span>)}
              </p>
              <QuestionText text={cells.question ?? ''} />
              {options.length > 0 ? (
                <ol className="draft-options">
                  {options.map((o, k) => (
                    <li key={k} className={o === cells.answer ? 'correct' : ''}>
                      <span className="draft-label">{label(cells, k)})</span> <InlineText text={o} />
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="draft-answer"><strong>{t('answer')}:</strong> <QuestionText text={cells.answer ?? ''} /></div>
              )}
              {cells.explanation && (
                <div className="draft-explanation"><strong>{t('explanation')}:</strong> <QuestionText text={cells.explanation} /></div>
              )}
              {(check?.problems.length || blockingNotes.length || markup.snippets.length || draft.warnings.length || math.length
                || check?.notes.some((n) => n.code === 'unknown_type')) ? (
                <ul className="issues">
                  {check?.problems.map((p) => <li key={p} className="issue bad">{t(`problem_${p}`)}</li>)}
                  {blockingNotes.map((n) => (
                    <li key={`${n.code}-${n.value}`} className="issue bad">
                      {t(`draftNote_${n.code as Exclude<typeof n.code, 'unknown_type'>}`, { v: n.value })}
                      {n.suggestion && (
                        <>
                          {' '}{t('draftSuggest', { v: n.suggestion })}
                          {onReplace && n.value && (
                            <button type="button" className="btn ghost small" onClick={() => onReplace(n.value, n.suggestion!)}>
                              {t('draftReplaceAll')}
                            </button>
                          )}
                        </>
                      )}
                    </li>
                  ))}
                  {markup.snippets.length > 0 && (
                    <li className={markup.block ? 'issue bad' : 'issue warn'}>
                      {t(markup.block ? 'draftMarkupBlock' : 'draftMarkupWarn', { v: markup.snippets.join('  ') })}
                    </li>
                  )}
                  {check?.notes.filter((n) => n.code === 'unknown_type').map((n) => (
                    <li key="type" className="issue warn">{t('note_unknown_type', { v: n.value })}</li>
                  ))}
                  {draft.warnings.includes('depends_on_other') && <li className="issue warn">{t('draftDepends')}</li>}
                  {math.map((tex) => <li key={tex} className="issue bad">{t('draftMathBroken')} <span className="mono">{tex}</span></li>)}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
