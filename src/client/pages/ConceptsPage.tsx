import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ImageTextArea } from '../imageField';
import type { BankTopic, ClassNode, ConceptDetail, ConceptDraftCheck, ConceptInput, DraftSeries, QuestionListItem, QuestionType } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { MultiSelect, Pagination, PlacementSelect, placementText, type Placement } from '../components';
import { CONCEPT_AI_STEPS, CONCEPT_GUIDE, CONCEPT_SAMPLE, type ConceptPlace, parseConcepts, type ParsedConcept } from '../conceptMarkup';
import { useConfirm } from '../confirm';
import { FormatArea } from '../formatBar';
import { useI18n } from '../i18n';
import { findMarkup } from '../markup';
import { brokenMath, InlineText, QuestionText } from '../questionText';
import { href, navigate } from '../router';
import { MarkupWarning } from './bank/QuestionFormPage';
import { ConceptSeriesNav, SeriesBar } from './ConceptSeries';

// Concepts: everyone reads them under Practice (#/concepts); the Concept menu edits them (#/bank/concepts).
// The same list and page serve both, with canEdit adding the editing tools.

const base = (canEdit: boolean) => (canEdit ? '/bank/concepts' : '/concepts');

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

/** Concepts, most recently changed first, in pages of a size the box sets (10 by default). */
export function ConceptsPage({ query, canEdit }: { query: URLSearchParams; canEdit: boolean }) {
  const { t, num, date } = useI18n();
  const queryKey = query.toString();
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.get('size')) || DEFAULT_PAGE_SIZE));
  const { data: page, error, reload } = useLoad(() => {
    const asked = new URLSearchParams(query);
    asked.set('size', String(pageSize));
    return api.concepts.list(asked);
  }, [queryKey]);
  const { data: classes } = useLoad(api.bank.classes);
  const [search, setSearch] = useState(query.get('search') ?? '');
  const [size, setSize] = useState(String(pageSize));
  const placement: Placement = {
    classId: Number(query.get('class')) || null,
    subjectId: Number(query.get('subject')) || null,
    chapterId: Number(query.get('chapter')) || null,
  };
  const go = (change: Record<string, string | number | null>) =>
    navigate(base(canEdit), { ...Object.fromEntries(query), page: null, ...change });

  return (
    <section className="concepts-page">
      <div className="page-head">
        <div>
          <h1>{t(canEdit ? 'navConcepts' : 'navLearn')}</h1>
          <p className="muted small">{t(canEdit ? 'conceptsEditHint' : 'conceptsHint')}</p>
        </div>
        {canEdit && (
          <div className="actions">
            <a className="btn ghost" href="#/bank/concepts/add">{t('addConceptsMarkup')}</a>
            <a className="btn primary" href="#/bank/concepts/new">+ {t('newConcept')}</a>
          </div>
        )}
      </div>
      <div className="card concept-filters">
        {classes && (
          <PlacementSelect classes={classes} value={placement} classRequired={false}
            onChange={(p) => go({ class: p.classId, subject: p.subjectId, chapter: p.chapterId })} />
        )}
        <form className="toolbar" onSubmit={(e) => {
          e.preventDefault();
          const n = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(Number(size)) || DEFAULT_PAGE_SIZE));
          setSize(String(n));
          go({ search: search.trim() || null, size: n === DEFAULT_PAGE_SIZE ? null : n });
        }}>
          <input type="search" placeholder={t('searchConcepts')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="page-size-field">
            <span className="muted small">{t('perPageLabel')}</span>
            <input type="number" min={1} max={MAX_PAGE_SIZE} value={size} onChange={(e) => setSize(e.target.value)} />
          </label>
          <button type="submit" className="btn ghost">{t('search')}</button>
          {page && <span className="muted small toolbar-count">{t('conceptsCount', { n: page.total })}</span>}
        </form>
      </div>
      {error ? <LoadError onRetry={reload} /> : !page ? <Loading /> : page.items.length === 0 ? (
        <div className="empty"><p>{t('noConcepts')}</p></div>
      ) : (
        <>
          <ul className="concept-list">
            {page.items.map((c) => (
              <li key={c.id} className="card concept-card">
                <a className="row-title" href={`#${base(canEdit)}/${c.id}`}>{c.title}</a>
                <p className="muted small">
                  {placementText(c.className, c.subjectName, c.chapterName)} · {t('changedOn', { d: date(c.updatedAt) })}
                </p>
                <div className="chips">
                  {c.tags.map((tag) => <span key={tag} className="chip">{tag}</span>)}
                  <span className="muted small">{t('conceptQuestionsN', { n: num(c.questionCount), m: num(c.mcqCount) })}</span>
                </div>
              </li>
            ))}
          </ul>
          <Pagination page={page.page} pageSize={page.pageSize} total={page.total}
            onPage={(p) => navigate(base(canEdit), { ...Object.fromEntries(query), page: p })} />
        </>
      )}
    </section>
  );
}

export function ConceptPage({ conceptId, canEdit, canSeeQuestions, seriesId = null }: {
  conceptId: number;
  canEdit: boolean;
  canSeeQuestions: boolean;
  /** Read inside this series: its bar, and previous and next. */
  seriesId?: number | null;
}) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data: concept, error, reload } = useLoad(() => api.concepts.get(conceptId), [conceptId]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (error) return <LoadError onRetry={reload} />;
  if (!concept) return <Loading />;

  const writtenCount = concept.questionCount - concept.mcqCount;
  // An exam of the linked MCQs, about a minute for each, or of the linked written questions with no time limit,
  // started at once.
  const practise = async (questionType: QuestionType) => {
    setBusy(true);
    setMessage(null);
    try {
      const count = Math.min(200, questionType === 'mcq' ? concept.mcqCount : writtenCount);
      const { id } = await api.createExam({
        title: concept.title, classId: concept.classId, questionType, timed: questionType === 'mcq',
        questionCount: count, durationMinutes: Math.min(240, count),
        negativeMarks: 0, questionSetMode: 'fixed', maxAttempts: null,
        subjectIds: [], chapterIds: [], topicIds: [], sourceIds: [], conceptId: concept.id,
      });
      const { attemptId } = await api.startAttempt(id);
      navigate(`/attempt/${attemptId}`);
    } catch {
      setMessage(t('genericError'));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!await ask({ message: t('deleteConceptConfirm', { name: concept.title }), tone: 'danger' })) return;
    try {
      await api.concepts.remove(concept.id);
      navigate('/bank/concepts');
    } catch {
      setMessage(t('genericError'));
    }
  };

  return (
    <section className="concept-page">
      <a className="back-link" href={`#${base(canEdit)}`}>← {t('backToList')}</a>
      <SeriesBar concept={concept} seriesId={seriesId} canEdit={canEdit} />
      <div className="page-head">
        <div className="title-line">
          <h1>{concept.title}</h1>
          <nav className="breadcrumb small">{placementText(concept.className, concept.subjectName, concept.chapterName)}</nav>
        </div>
        <div className="actions">
          <a className="btn ghost" href={`#${base(canEdit)}/${concept.id}/print`}>🖨 {t('makePdf')}</a>
          {canEdit && (
            <>
              <a className="btn ghost" href={`#/bank/concepts/${concept.id}/edit`}>{t('edit')}</a>
              <button type="button" className="btn ghost danger" onClick={remove}>{t('delete')}</button>
            </>
          )}
        </div>
      </div>
      {message && <div className="notice error">{message}</div>}
      <article className="card detail-card concept-body">
        {concept.tags.length > 0 && (
          <div className="chips">{concept.tags.map((tag) => <span key={tag} className="chip">{tag}</span>)}</div>
        )}
        <QuestionText text={concept.body} />
      </article>
      <ConceptSeriesNav key={concept.id} concept={concept} seriesId={seriesId} canEdit={canEdit} />
      <div className="card concept-practice">
        <span>{t('conceptQuestionsN', { n: num(concept.questionCount), m: num(concept.mcqCount) })}</span>
        <button type="button" className="btn primary" disabled={busy || concept.mcqCount === 0} onClick={() => practise('mcq')}>
          {concept.mcqCount ? t('practiseConcept', { n: num(Math.min(200, concept.mcqCount)) }) : t('practiseNone')}
        </button>
        {writtenCount > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => practise('written')}>
            {t('practiseWritten', { n: num(Math.min(200, writtenCount)) })}
          </button>
        )}
      </div>
      {canEdit && concept.questions && (
        <LinkedQuestions concept={concept} canSeeQuestions={canSeeQuestions} onSaved={reload} />
      )}
    </section>
  );
}

/** The questions linked to a concept, with a search to link more. Each change saves at once. */
/** Questions to link to a concept: words searched in its class (and subject), or "#123" / "123" for that question.
 * Null for an empty search, which would list the whole class. */
async function findQuestions(search: string, classId: number, subjectId: number | null) {
  const words = search.trim();
  if (!words) return null;
  const byId = /^#?\d+$/.test(words);
  const query = new URLSearchParams({ class: String(classId), search: byId ? `#${words.replace('#', '')}` : words });
  if (subjectId && !byId) query.set('subject', String(subjectId));
  return (await api.bank.questions(query)).items;
}

function LinkedQuestions({ concept, canSeeQuestions, onSaved }: { concept: ConceptDetail; canSeeQuestions: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const linked = concept.questions ?? [];
  const ids = linked.map((q) => q.id);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<QuestionListItem[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async (next: number[]) => {
    setSaving(true);
    setFailed(false);
    try {
      await api.concepts.setQuestions(concept.id, next);
      onSaved();
    } catch {
      setFailed(true);
    }
    setSaving(false);
  };

  const find = async (event: FormEvent) => {
    event.preventDefault();
    try {
      setFound(await findQuestions(search, concept.classId, concept.subjectId));
    } catch {
      setFailed(true);
    }
  };

  const title = (q: { id: number; prompt: string }) => (
    <>
      <span className="muted small mono">#{q.id}</span>{' '}
      {canSeeQuestions ? <a href={`#/bank/questions/${q.id}`}><InlineText text={q.prompt.split('\n')[0]} /></a>
        : <InlineText text={q.prompt.split('\n')[0]} />}
    </>
  );

  return (
    <div className="card detail-card linked-questions">
      <h2>{t('linkedQuestions')}</h2>
      {linked.length === 0 ? <p className="muted">{t('noLinkedQuestions')}</p> : (
        <ul className="linked-list">
          {linked.map((q) => (
            <li key={q.id} className={q.archived ? 'archived' : ''}>
              <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
              <span className="linked-text">{title(q)}{q.archived && <span className="badge expired">{t('statusArchived')}</span>}</span>
              <button type="button" className="btn ghost small danger" disabled={saving}
                onClick={() => save(ids.filter((x) => x !== q.id))}>{t('remove')}</button>
            </li>
          ))}
        </ul>
      )}
      <form className="toolbar" onSubmit={find}>
        <input type="search" placeholder={t('searchQuestionsToLink')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="submit" className="btn ghost">{t('search')}</button>
      </form>
      {found && (found.length === 0 ? <p className="muted small">{t('noQuestionsFound')}</p> : (
        <ul className="linked-list">
          {found.map((q) => (
            <li key={q.id}>
              <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
              <span className="linked-text">{title(q)}</span>
              {ids.includes(q.id) ? <span className="muted small">{t('linkedAlready')}</span> : (
                <button type="button" className="btn ghost small" disabled={saving} onClick={() => save([...ids, q.id])}>
                  + {t('linkQuestion')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ))}
      {failed && <p className="availability bad small">{t('genericError')}</p>}
    </div>
  );
}

/** Create a concept, or edit one when conceptId is given. */
export function ConceptFormPage({ conceptId }: { conceptId?: number }) {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(
    () => Promise.all([api.bank.classes(), api.bank.topics(), conceptId === undefined ? Promise.resolve(null) : api.concepts.get(conceptId)]),
    [conceptId],
  );
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, topics, concept] = data;
  const back = concept ? `#/bank/concepts/${concept.id}` : '#/bank/concepts';
  return (
    <section className="concept-form-page">
      <a className="back-link" href={back}>← {t('backToList')}</a>
      <div className="page-head"><h1>{t(concept ? 'editConcept' : 'newConcept')}</h1></div>
      <ConceptForm classes={classes} topics={topics} initial={concept} cancelHref={back} />
    </section>
  );
}

function ConceptForm({ classes, topics, initial, cancelHref }: {
  classes: ClassNode[];
  topics: BankTopic[];
  initial: ConceptDetail | null;
  cancelHref: string;
}) {
  const { t } = useI18n();
  const [placement, setPlacement] = useState<Placement>({
    classId: initial?.classId ?? classes[0]?.id ?? null,
    subjectId: initial?.subjectId ?? null,
    chapterId: initial?.chapterId ?? null,
  });
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [topicIds, setTopicIds] = useState<number[]>(initial?.topicIds ?? []);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // "### " headings are part of a concept's format.
  const markup = findMarkup([title, body]).filter((x) => !x.startsWith('#'));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    const input: ConceptInput = {
      title: title.trim(), body, classId: placement.classId!, subjectId: placement.subjectId, chapterId: placement.chapterId,
      topicIds, questionIds: initial?.questions?.map((q) => q.id) ?? [],
    };
    try {
      if (initial) {
        await api.concepts.update(initial.id, input);
        navigate(`/bank/concepts/${initial.id}`);
      } else {
        const { id } = await api.concepts.create(input);
        navigate(`/bank/concepts/${id}`);
      }
    } catch (e) {
      setMessage(t(e instanceof ApiError && e.code === 'duplicate' ? 'conceptDuplicate' : 'genericError'));
      setSaving(false);
    }
  };

  return (
    <form className="card form-card concept-form" onSubmit={submit}>
      <PlacementSelect classes={classes} value={placement} onChange={setPlacement} />
      <label className="field">
        <span>{t('conceptTitle')}</span>
        <input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="field">
        <span>{t('conceptBody')}</span>
        <FormatArea>
          <ImageTextArea aria-label={t('conceptBody')} required rows={14} className="concept-textarea" value={body} onChange={setBody} />
        </FormatArea>
        <small className="muted">{t('conceptBodyHint')}</small>
      </div>
      <div className="field">
        <span>{t('navBankTopics')}</span>
        <MultiSelect label={t('navBankTopics')} allLabel={t('noneOption')} searchLabel={t('searchTopics')}
          items={topics.map((x) => ({ id: x.id, label: x.name }))} selected={topicIds} onChange={setTopicIds} />
      </div>
      {markup.length > 0 && <MarkupWarning snippets={markup} />}
      {body.trim() && (
        <div className="concept-preview">
          <strong>{t('conceptPreview')}</strong>
          <h2>{title}</h2>
          <QuestionText text={body} />
        </div>
      )}
      {message && <div className="notice error">{message}</div>}
      <div className="actions">
        <a className="btn ghost" href={cancelHref}>{t('cancel')}</a>
        <button type="submit" className="btn primary" disabled={saving}>{t('save')}</button>
      </div>
    </form>
  );
}

// Add concepts in markup: preview each as the site will show it, then save the good ones.

const MARKUP_KEY = 'examghor.addconcepts.markup';
const PLACE_KEY = 'examghor.addconcepts.place';
const CHECK_BATCH = 50;
const SAVE_BATCH = 25;

export function AddConceptsPage() {
  const { t } = useI18n();
  const ask = useConfirm();
  const { data, error, reload } = useLoad(() => Promise.all([api.bank.classes(), api.bank.topics()]));
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(MARKUP_KEY) ?? '';
    } catch {
      return '';
    }
  });
  // Where the concepts go, picked here so the markup (and the guide given to an AI tool) needs no names.
  const [placement, setPlacement] = useState<Placement & { topicIds: number[] }>(() => {
    try {
      return JSON.parse(localStorage.getItem(PLACE_KEY) ?? '') as Placement & { topicIds: number[] };
    } catch {
      return { classId: null, subjectId: null, chapterId: null, topicIds: [] };
    }
  });
  const [preview, setPreview] = useState<{ id: number; concepts: ParsedConcept[]; stray: number[] } | null>(null);
  const [copied, setCopied] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem(MARKUP_KEY, text);
      localStorage.setItem(PLACE_KEY, JSON.stringify(placement));
    } catch {
      // Drafts are a convenience; without storage they last until the page closes.
    }
  }, [text, placement]);

  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, topics] = data;

  const klass = classes.find((k) => k.id === placement.classId);
  const subject = klass?.subjects.find((s) => s.id === placement.subjectId);
  const place: ConceptPlace = {
    class: klass?.name ?? '',
    subject: subject?.name ?? '',
    chapter: subject?.chapters.find((h) => h.id === placement.chapterId)?.name ?? '',
    tags: topics.filter((x) => placement.topicIds.includes(x.id)).map((x) => x.slug).join(', '),
  };
  // Text copied from an AI tool's drawn answer (not its code block) has \` for backticks and a \ ending many lines;
  // its equations have lost their LaTeX already.
  const copiedDrawn = /\\`/.test(text) || (text.match(/[^\\]\\$/gm) ?? []).length >= 3;
  const show = () => {
    const parsed = parseConcepts(text, place);
    setPreview({ id: Date.now(), concepts: parsed.concepts, stray: parsed.strayLines });
  };
  const copyGuide = async () => {
    try {
      await navigator.clipboard.writeText(CONCEPT_GUIDE);
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch {
      setCopied(false);
    }
  };
  const goToLine = (line: number) => {
    const el = area.current;
    if (!el) return;
    const at = text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(at, at);
  };
  // Selects a piece of the markup, such as a broken equation, so it can be fixed in place.
  const select = (piece: string) => {
    const el = area.current;
    const at = text.indexOf(piece);
    if (!el || at < 0) return;
    // The box sits above the preview, and a textarea does not scroll to a selection by itself: bring both into view.
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const line = text.slice(0, at).split('\n').length - 1;
    const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.scrollTop = Math.max(0, (line - 3) * lineHeight);
    el.focus({ preventScroll: true });
    el.setSelectionRange(at, at + piece.length);
  };
  // Takes a broken equation out of the markup, with its $$ … $$, $ … $, \[ … \] or \( … \) around it.
  const removeMath = (tex: string) => {
    const quoted = tex.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const around = new RegExp(`\\$\\$\\s*${quoted}\\s*\\$\\$|\\$${quoted}\\$|\\\\\\[\\s*${quoted}\\s*\\\\\\]|\\\\\\(\\s*${quoted}\\s*\\\\\\)`, 'g');
    const removed = text.replace(around, '');
    const next = removed === text ? text.split(tex).join('') : removed;
    setText(next);
    // The preview runs again, so the concept shows what is left.
    const parsed = parseConcepts(next, place);
    setPreview({ id: Date.now(), concepts: parsed.concepts, stray: parsed.strayLines });
  };
  const replace = (from: string, to: string) => {
    setText(text.split(from).join(to));
    setPreview(null);
  };
  const clear = async () => {
    if (text.trim() && !await ask({ message: t('markupClearConfirm'), tone: 'danger' })) return;
    setText('');
    setPreview(null);
  };

  return (
    <section className="add-questions">
      <a className="back-link" href="#/bank/concepts">← {t('backToList')}</a>
      <div className="page-head">
        <div>
          <h1>{t('addConceptsMarkup')}</h1>
          <p className="muted small">{t('conceptMarkupHint')}</p>
        </div>
      </div>
      <div className="card concept-filters">
        <strong>{t('conceptsGoTo')}</strong>
        <PlacementSelect classes={classes} value={placement} classRequired={false}
          onChange={(p) => { setPlacement({ ...placement, ...p }); setPreview(null); }} />
        <div className="field">
          <span>{t('navBankTopics')}</span>
          <MultiSelect label={t('navBankTopics')} allLabel={t('noneOption')} searchLabel={t('searchTopics')}
            items={topics.map((x) => ({ id: x.id, label: x.name }))} selected={placement.topicIds}
            onChange={(topicIds) => { setPlacement({ ...placement, topicIds }); setPreview(null); }} />
        </div>
        {!placement.classId && <div className="notice warn small">{t('conceptPickClass')}</div>}
      </div>
      {/* Open while the box is empty, when the admin is about to ask an AI tool. */}
      <details className="markup-rules" open={!text.trim()}>
        <summary>{t('conceptAiSteps')}</summary>
        <ol className="ai-steps">{CONCEPT_AI_STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
      </details>
      <details className="markup-rules">
        <summary>{t('conceptGuideShow')}</summary>
        <div className="guide-copy">
          <button type="button" className="btn small" onClick={copyGuide}>{copied ? t('guideCopiedShort') : t('markupCopyGuide')}</button>
        </div>
        <pre>{CONCEPT_GUIDE}</pre>
      </details>
      <div className="markup-editor">
        <FormatArea>
          <textarea ref={area} rows={16} className="markup-input" spellCheck={false} value={text} placeholder={CONCEPT_SAMPLE}
            onChange={(e) => { setText(e.target.value); setPreview(null); }} />
        </FormatArea>
        <div className="actions">
          <button type="button" className="btn primary" disabled={!text.trim()} onClick={show}>{t('preview')}</button>
          <button type="button" className="btn ghost" onClick={copyGuide}>{copied ? t('guideCopiedShort') : t('markupCopyGuide')}</button>
          {!text.trim() && <button type="button" className="btn ghost" onClick={() => setText(CONCEPT_SAMPLE)}>{t('markupSample')}</button>}
          <button type="button" className="btn ghost danger" disabled={!text.trim()} onClick={clear}>{t('markupClear')}</button>
        </div>
      </div>
      {copiedDrawn && <div className="notice warn small">{t('copiedFromDrawn')}</div>}
      {preview && preview.stray.length > 0 && (
        <div className="notice info small">{t('conceptStrayLines', { v: preview.stray.slice(0, 10).join(', ') })}</div>
      )}
      {preview && (preview.concepts.length === 0
        ? <div className="notice warn">{t('noConceptsParsed')}</div>
        : <ConceptDraftPreview key={preview.id} concepts={preview.concepts} classId={placement.classId} subjectId={placement.subjectId} onGoToLine={goToLine} onSelect={select} onRemoveMath={removeMath} onReplace={replace} />)}
    </section>
  );
}

type DraftStatus = 'ok' | 'duplicate' | 'repeat' | 'bad' | 'saved';

function ConceptDraftPreview({ concepts, classId, subjectId, onGoToLine, onSelect, onRemoveMath, onReplace }: {
  concepts: ParsedConcept[];
  classId: number | null;
  subjectId: number | null;
  onGoToLine: (line: number) => void;
  onSelect: (piece: string) => void;
  onRemoveMath: (tex: string) => void;
  onReplace: (from: string, to: string) => void;
}) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const [checks, setChecks] = useState<Map<number, ConceptDraftCheck> | null>(null);
  // Equations that would show wrong, for each concept.
  const [broken, setBroken] = useState<Map<number, string[]>>(new Map());
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Map<number, number>>(new Map());
  // Questions picked for each concept (by row number), linked to it once it is saved.
  const [picked, setPicked] = useState<Map<number, QuestionListItem[]>>(new Map());
  const pick = (row: number, list: QuestionListItem[]) => setPicked(new Map(picked).set(row, list));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  // Optionally the saved concepts, in their pasted order, become a new series or join the end of one.
  const [seriesMode, setSeriesMode] = useState<'none' | 'new' | 'existing'>('none');
  const [seriesTitle, setSeriesTitle] = useState('');
  const [seriesPick, setSeriesPick] = useState(0);
  const [savedSeries, setSavedSeries] = useState<number | null>(null);
  const { data: seriesList } = useLoad(() => (classId ? api.concepts.series(classId) : Promise.resolve([])), [classId]);

  useEffect(() => {
    let live = true;
    (async () => {
      const math = new Map<number, string[]>();
      for (const d of concepts) math.set(d.rowNumber, await brokenMath([d.cells.title, d.cells.body]));
      if (live) setBroken(math);
      const found = new Map<number, ConceptDraftCheck>();
      for (let i = 0; i < concepts.length; i += CHECK_BATCH) {
        const rows = concepts.slice(i, i + CHECK_BATCH).map(({ rowNumber, cells }) => ({ rowNumber, cells }));
        for (const check of await api.concepts.checkDrafts(rows)) found.set(check.rowNumber, check);
      }
      if (live) setChecks(found);
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [concepts]);

  const view = useMemo(() => {
    if (!checks) return null;
    const first = new Map<string, number>();
    return concepts.map((d) => {
      const check = checks.get(d.rowNumber);
      const markup = findMarkup([d.cells.title, d.cells.body]).filter((x) => !x.startsWith('#'));
      const math = broken.get(d.rowNumber) ?? [];
      const key = `${d.cells.class}|${d.cells.title}`.toLowerCase();
      const repeatOf = first.get(key);
      if (repeatOf === undefined) first.set(key, d.rowNumber);
      const status: DraftStatus = saved.has(d.rowNumber) ? 'saved'
        : check?.problems.length || check?.notes.length || math.length ? 'bad'
        : check?.duplicateOf ? 'duplicate' : repeatOf !== undefined ? 'repeat' : 'ok';
      return { draft: d, check, markup, math, status, repeatOf };
    });
  }, [checks, broken, concepts, saved]);

  if (failed) return <div className="notice error">{t('genericError')}</div>;
  if (!view) return <div className="notice info">{t('previewChecking')}</div>;

  const savable = view.filter((v) => v.status === 'ok');
  const count = (s: DraftStatus) => view.filter((v) => v.status === s).length;
  const bad = count('bad') + count('duplicate') + count('repeat');

  const wantSeries: DraftSeries | undefined = seriesMode === 'new' && seriesTitle.trim() ? { title: seriesTitle.trim() }
    : seriesMode === 'existing' && seriesPick ? { id: seriesPick } : undefined;
  const seriesIncomplete = seriesMode !== 'none' && !wantSeries;

  const save = async () => {
    if (bad > 0 && !await ask({ message: t('conceptDraftsSaveConfirm', { n: savable.length, bad }) })) return;
    setSaving(true);
    setMessage(null);
    const done = new Map(saved);
    // For a series, concepts already in the bank go too, so they take their place in the order; the site skips saving them.
    const sent = wantSeries ? view.filter((v) => v.status === 'ok' || v.status === 'duplicate') : savable;
    let series = wantSeries;
    try {
      for (let i = 0; i < sent.length; i += SAVE_BATCH) {
        const rows = sent.slice(i, i + SAVE_BATCH).map((v) => ({ rowNumber: v.draft.rowNumber, cells: v.draft.cells }));
        const result = await api.concepts.saveDrafts(rows, series);
        // Later batches join the series the first one made.
        if (result.seriesId) {
          series = { id: result.seriesId };
          setSavedSeries(result.seriesId);
        }
        for (const s of result.saved) {
          const questions = picked.get(s.rowNumber) ?? [];
          if (questions.length) await api.concepts.setQuestions(s.conceptId, questions.map((q) => q.id));
          done.set(s.rowNumber, s.conceptId);
        }
        setSaved(new Map(done));
      }
      setMessage({ text: t('conceptDraftsSaved', { n: done.size - saved.size }) });
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
    setSaving(false);
  };

  return (
    <div className="draft-preview">
      <div className="card draft-summary">
        <span>
          {t('conceptDraftsSummary', { ok: count('ok'), dup: count('duplicate') + count('repeat'), bad: count('bad') })}
          {count('saved') > 0 && ` · ${t('draftsSavedN', { n: count('saved') })}`}
        </span>
        <button type="button" className="btn primary" disabled={saving || savable.length === 0 || seriesIncomplete} onClick={save}>
          {saving ? t('draftsSaving') : t('draftsSave', { n: savable.length })}
        </button>
      </div>
      {classId && (
        <div className="card draft-series">
          <div className="segmented">
            <button type="button" className={seriesMode === 'none' ? 'on' : ''} onClick={() => setSeriesMode('none')}>{t('draftSeriesNone')}</button>
            <button type="button" className={seriesMode === 'new' ? 'on' : ''} onClick={() => setSeriesMode('new')}>{t('draftSeriesNew')}</button>
            {(seriesList?.length ?? 0) > 0 && (
              <button type="button" className={seriesMode === 'existing' ? 'on' : ''} onClick={() => setSeriesMode('existing')}>{t('draftSeriesExisting')}</button>
            )}
          </div>
          {seriesMode === 'new' && (
            <input type="text" maxLength={200} placeholder={t('seriesTitle')} value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} />
          )}
          {seriesMode === 'existing' && (
            <select value={seriesPick} onChange={(e) => setSeriesPick(Number(e.target.value))}>
              <option value={0}>{t('draftSeriesPick')}</option>
              {seriesList?.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          )}
          {seriesMode !== 'none' && <small className="muted">{t('draftSeriesHint')}</small>}
        </div>
      )}
      {message && <div className={message.bad ? 'notice error' : 'notice info'}>{message.text}</div>}
      {savedSeries && <div className="notice info"><a href={`#/bank/series/${savedSeries}`}>{t('draftSeriesOpen')} →</a></div>}
      <ol className="draft-list">
        {view.map(({ draft, check, markup, math, status, repeatOf }) => {
          const { cells } = draft;
          const tags = (cells.tags ?? '').split(',').map((x) => x.trim()).filter(Boolean);
          return (
            <li key={draft.rowNumber} className={`card draft-card status-${status}`}>
              <div className="draft-head">
                <strong>{num(draft.rowNumber)}.</strong>
                <button type="button" className="btn ghost small" onClick={() => onGoToLine(draft.line)}>{t('draftLine', { n: draft.line })}</button>
                <span className={`badge draft-status ${status}`}>
                  {status === 'ok' ? t('draftStatusOk')
                    : status === 'saved' ? <a href={`#/bank/concepts/${saved.get(draft.rowNumber)}`}>{t('draftStatusSaved')}</a>
                    : status === 'duplicate' ? t('conceptStatusDup')
                    : status === 'repeat' ? t('draftStatusRepeat', { v: repeatOf! })
                    : t('draftStatusBad')}
                </span>
              </div>
              <p className="muted small draft-place">
                {[cells.class, cells.subject, cells.chapter].filter(Boolean).join(' › ') || t('draftNoPlacement')}
                {tags.map((tag) => <span key={tag} className="chip">{tag}</span>)}
              </p>
              <h3 className="concept-draft-title">{cells.title}</h3>
              <QuestionText text={cells.body ?? ''} />
              {(check?.problems.length || check?.notes.length || markup.length || math.length) ? (
                <ul className="issues">
                  {check?.problems.map((p) => <li key={p} className="issue bad">{t(`conceptProblem_${p as 'title'}`)}</li>)}
                  {check?.notes.map((n) => (
                    <li key={`${n.code}-${n.value}`} className="issue bad">
                      {n.code === 'missing_class' ? t('conceptNoClass') : t(`draftNote_${n.code as Exclude<typeof n.code, 'unknown_type'>}`, { v: n.value })}
                      {n.suggestion && (
                        <>
                          {' '}{t('draftSuggest', { v: n.suggestion })}
                          {n.value && (
                            <button type="button" className="btn ghost small" onClick={() => onReplace(n.value, n.suggestion!)}>
                              {t('draftReplaceAll')}
                            </button>
                          )}
                        </>
                      )}
                    </li>
                  ))}
                  {markup.length > 0 && <li className="issue warn">{t('draftMarkupWarn', { v: markup.join('  ') })}</li>}
                  {math.map((tex) => (
                    <li key={tex} className="issue bad">
                      {t('draftMathBroken')} <span className="mono">{tex}</span>{' '}
                      <button type="button" className="btn ghost small" onClick={() => onSelect(tex)}>{t('showInBox')}</button>
                      <button type="button" className="btn ghost small danger" onClick={() => onRemoveMath(tex)}>{t('removeMath')}</button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {classId && (
                <DraftQuestions classId={classId} subjectId={subjectId} picked={picked.get(draft.rowNumber) ?? []}
                  locked={status === 'saved' || saving} onChange={(list) => pick(draft.rowNumber, list)} />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Existing questions picked for a concept that is not saved yet; saving the concept links them. */
function DraftQuestions({ classId, subjectId, picked, locked, onChange }: {
  classId: number;
  subjectId: number | null;
  picked: QuestionListItem[];
  locked: boolean;
  onChange: (list: QuestionListItem[]) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<QuestionListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ids = picked.map((q) => q.id);

  const find = async (event: FormEvent) => {
    event.preventDefault();
    setFailed(false);
    try {
      setFound(await findQuestions(search, classId, subjectId));
    } catch {
      setFailed(true);
    }
  };
  const row = (q: QuestionListItem, action: ReactNode) => (
    <li key={q.id}>
      <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
      <span className="linked-text"><span className="muted small mono">#{q.id}</span> <InlineText text={q.prompt.split('\n')[0]} /></span>
      {action}
    </li>
  );

  return (
    <div className="draft-questions">
      <div className="draft-questions-head">
        <strong className="small">{t('linkedQuestions')} ({picked.length})</strong>
        {!locked && (
          <button type="button" className="btn ghost small" onClick={() => setOpen(!open)}>
            {open ? t('close') : `+ ${t('linkQuestion')}`}
          </button>
        )}
      </div>
      {picked.length > 0 && (
        <ul className="linked-list">
          {picked.map((q) => row(q, !locked && (
            <button type="button" className="btn ghost small danger" onClick={() => onChange(picked.filter((x) => x.id !== q.id))}>
              {t('remove')}
            </button>
          )))}
        </ul>
      )}
      {open && !locked && (
        <>
          <form className="toolbar" onSubmit={find}>
            <input type="search" placeholder={t('searchQuestionsToLink')} value={search} onChange={(e) => setSearch(e.target.value)} />
            <button type="submit" className="btn ghost">{t('search')}</button>
          </form>
          {found && (found.length === 0 ? <p className="muted small">{t('noQuestionsFound')}</p> : (
            <ul className="linked-list">
              {found.map((q) => row(q, ids.includes(q.id) ? <span className="muted small">{t('linkedAlready')}</span> : (
                <button type="button" className="btn ghost small" onClick={() => onChange([...picked, q])}>+ {t('linkQuestion')}</button>
              )))}
            </ul>
          ))}
          {failed && <p className="availability bad small">{t('genericError')}</p>}
        </>
      )}
    </div>
  );
}


/** A question's concepts, on its page: chips, and a picker of its class's concepts. Each change saves at once. */
export function QuestionConcepts({ questionId, classId, concepts, canEdit, onSaved }: {
  questionId: number;
  classId: number;
  concepts: { id: number; title: string }[];
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const { data: all } = useLoad(
    () => (canEdit ? api.concepts.list(new URLSearchParams({ class: String(classId), size: '500' })) : Promise.resolve(null)),
    [classId, canEdit],
  );
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const ids = concepts.map((c) => c.id);
  const save = async (next: number[]) => {
    setSaving(true);
    setFailed(false);
    try {
      await api.bank.setQuestionConcepts(questionId, next);
      onSaved();
    } catch {
      setFailed(true);
    }
    setSaving(false);
  };
  return (
    <div className="tag-editor">
      <div className="chips">
        {concepts.length === 0 && !canEdit && <p className="muted">—</p>}
        {concepts.map((c) => (
          <span key={c.id} className="chip tag">
            <a href={`#/concepts/${c.id}`}>{c.title}</a>
            {canEdit && (
              <button type="button" aria-label={`${t('remove')} ${c.title}`} disabled={saving}
                onClick={() => save(ids.filter((x) => x !== c.id))}>✕</button>
            )}
          </span>
        ))}
        {canEdit && all && (
          <MultiSelect label={t('navConcepts')} allLabel={t('addConcept')} buttonLabel={`+ ${t('addConcept')}`}
            searchLabel={t('searchConcepts')} items={all.items.map((c) => ({ id: c.id, label: c.title }))}
            selected={ids} onChange={save} />
        )}
      </div>
      {failed && <p className="availability bad small">{t('genericError')}</p>}
    </div>
  );
}
