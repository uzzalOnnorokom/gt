import { useEffect, useRef, useState } from 'react';
import type { ClassNode, PassageCheck, PassageDetail } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { PageSizeSelect, Pagination } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { PASSAGE_SAMPLE, type ParsedPassage, parsePassages, passageGuide, passageToMarkup } from '../../passageMarkup';
import { href, navigate } from '../../router';
import { OcrTab } from '../bank/OcrTab';
import { PassageForm } from './PassageForm';
import { PassageExplanation, PassageText } from './PassageText';

// The Passages bank menu: English passages (src/shared/passage.ts) listed by class, subject and topic, added as
// markup (typed, from an AI tool, or from the OCR tab), and each opened to see, edit as markup, or remove.

const MARKUP_KEY = 'examghor.passages.markup';
const PLACE_KEY = 'examghor.passages.place';

function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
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

/**
 * The passage lists' filters, kept in the address: class, subject, chapter, topic and kind. Subject is offered from
 * the start (every class's, when no class is chosen); chapter and topic belong to one subject, so they wait for it.
 */
export function PassageFilters({ classes, query, path }: { classes: ClassNode[]; query: URLSearchParams; path: string }) {
  const { t } = useI18n();
  const set = (change: Record<string, string | number | null>) => navigate(path, { ...Object.fromEntries(query), ...change, page: null });
  const klass = classes.find((k) => k.id === Number(query.get('class')));
  const subjects = (klass ? [klass] : classes).flatMap((k) => k.subjects.map((s) => ({ ...s, classId: k.id, className: k.name })));
  const subject = subjects.find((s) => s.id === Number(query.get('subject')));
  return (
    <div className="toolbar passage-filters">
      <select aria-label={t('className')} value={klass?.id ?? ''} onChange={(e) => set({ class: e.target.value || null, subject: null, topic: null, chapter: null })}>
        <option value="">{t('allClasses')}</option>
        {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
      </select>
      <select aria-label={t('subjectName')} value={subject?.id ?? ''}
        onChange={(e) => {
          const chosen = subjects.find((s) => s.id === Number(e.target.value));
          set({ class: chosen ? chosen.classId : query.get('class'), subject: chosen?.id ?? null, topic: null, chapter: null });
        }}>
        <option value="">{t('allSubjects')}</option>
        {subjects.map((s) => <option key={s.id} value={s.id}>{klass ? s.name : `${s.className} › ${s.name}`}</option>)}
      </select>
      <select aria-label={t('chapterName')} value={query.get('chapter') ?? ''} disabled={!subject?.chapters.length}
        title={subject ? undefined : t('passageFilterSubjectFirst')} onChange={(e) => set({ chapter: e.target.value || null })}>
        <option value="">{t('allChapters')}</option>
        {subject?.chapters.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select aria-label={t('subjectTopics')} value={query.get('topic') ?? ''} disabled={!subject?.topics.length}
        title={subject ? undefined : t('passageFilterSubjectFirst')} onChange={(e) => set({ topic: e.target.value || null })}>
        <option value="">{t('allTopicsFilter')}</option>
        {subject?.topics.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      <select aria-label={t('passageKind')} value={query.get('kind') ?? ''} onChange={(e) => set({ kind: e.target.value || null })}>
        <option value="">{t('passageKindAll')}</option>
        <option value="gap">{t('passageKind_gap')}</option>
        <option value="written">{t('passageKind_written')}</option>
      </select>
    </div>
  );
}

export function PassagesListPage({ query }: { query: URLSearchParams }) {
  const { t, num } = useI18n();
  const queryKey = query.toString();
  const { data: classes, error: classesError, reload: reloadClasses } = useLoad(api.bank.classes);
  const { data: page, error, reload } = useLoad(() => api.passages.bankList(query), [queryKey]);
  const [search, setSearch] = useState(query.get('q') ?? '');
  if (classesError || error) return <LoadError onRetry={() => { reloadClasses(); reload(); }} />;
  if (!classes) return <Loading />;
  const archived = query.get('archived') === '1';
  const go = (change: Record<string, string | number | null>) => navigate('/bank/passages', { ...Object.fromEntries(query), page: null, ...change });
  const filtered = ['class', 'subject', 'chapter', 'topic', 'kind', 'q', 'archived'].some((k) => query.get(k));
  return (
    <section className="passages-bank">
      <div className="page-head">
        <div>
          <h1>{t('navPassages')}</h1>
          <p className="muted small">{t('passagesHint')}</p>
        </div>
        <a className="btn primary" href="#/bank/passages/add">+ {t('passageAdd')}</a>
      </div>
      <PassageFilters classes={classes} query={query} path="/bank/passages" />
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); go({ q: search || null }); }}>
        <input type="search" placeholder={t('passageSearch')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <button type="submit" className="btn small">{t('search')}</button>
        <label className="check small">
          <input type="checkbox" checked={archived} onChange={() => go({ archived: archived ? null : '1' })} />
          {t('passageArchived')}
        </label>
        <PageSizeSelect value={page?.pageSize ?? 20} onChange={(size) => go({ size })} />
        {filtered && (
          <button type="button" className="link small" onClick={() => { setSearch(''); navigate('/bank/passages', { size: query.get('size') }); }}>
            {t('clearFilters')}
          </button>
        )}
      </form>
      {!page ? <Loading /> : page.passages.length === 0 ? <p className="muted">{t('passageNone')}</p> : (
        <>
          <p className="muted small">{t('passageCount', { n: num(page.total) })}</p>
          <ul className="passage-list">
            {page.passages.map((p) => (
              <li key={p.id} className="card passage-row">
                <a href={`#/bank/passages/${p.id}`}>
                  <span className="passage-row-head">
                    {p.number !== null && <strong>{num(p.number)}.</strong>}
                    <span className="badge">{t(`passageKind_${p.kind}`)}</span>
                    {p.topicName && <span className="badge partly">{p.topicName}</span>}
                    <span className="muted small">{[p.className, p.subjectName, p.chapterName].filter(Boolean).join(' › ')}</span>
                    <span className="spacer" />
                    <span className="muted small">{t('passageMarks', { n: num(p.marks) })}{p.kind === 'gap' ? ` · ${t('passageBlanks', { n: num(p.blankCount) })}` : ''}</span>
                  </span>
                  <span className="passage-row-text">{p.instruction}</span>
                </a>
              </li>
            ))}
          </ul>
          <Pagination page={page.page} pageSize={page.pageSize} total={page.total}
            onPage={(n) => navigate('/bank/passages', { ...Object.fromEntries(query), page: n })} />
        </>
      )}
    </section>
  );
}

/** Problems as words: the server's codes and the markup's own. */
function problemText(t: ReturnType<typeof useI18n>['t'], code: string) {
  const [kind, value = ''] = code.split(':');
  switch (kind) {
    case 'unknown_class': return t('passageProblemClass', { v: value });
    case 'unknown_subject': return t('passageProblemSubject', { v: value });
    case 'unknown_topic': return t('passageProblemTopic', { v: value });
    case 'unknown_chapter': return t('passageProblemChapter', { v: value });
    case 'chapter': return t('passageProblemChapter', { v: value });
    case 'answer_missing': return t('passageProblemAnswer', { v: value });
    case 'answer_parts': return t('passageProblemParts', { v: value });
    case 'answer_extra': return t('passageProblemExtra', { v: value });
    case 'no_blanks': return t('passageProblemNoBlanks');
    case 'answer': return t('passageProblemModel');
    case 'instruction': return t('passageProblemInstruction');
    case 'marks': return t('passageProblemMarks');
    case 'explanation': return t('passageProblemExplanation');
    case 'class': return t('passageProblemNoClass');
    case 'subject': return t('passageProblemNoSubject');
    default: return code;
  }
}

/** A passage as the preview shows it: where it sits, its text with the answers in place, and its problems. */
function PassagePreview({ p, check, onGoTo }: { p: ParsedPassage; check?: PassageCheck; onGoTo?: () => void }) {
  const { t, num } = useI18n();
  const problems = [...new Set([...p.problems, ...(check?.problems ?? [])])];
  const ok = !problems.length && !check?.duplicateOf;
  return (
    <li className={`card passage-preview ${ok ? '' : 'has-problem'}`}>
      <div className="passage-row-head">
        {p.input.number !== null && <strong>{num(p.input.number)}.</strong>}
        <span className="badge">{t(`passageKind_${p.input.kind}`)}</span>
        {p.topicLabel && <span className="badge partly">{p.topicLabel}</span>}
        <span className="muted small">{[p.classLabel, p.subjectLabel, p.chapterLabel].filter(Boolean).join(' › ')}</span>
        <span className="spacer" />
        <span className="muted small">{t('passageMarks', { n: num(p.input.marks) })}</span>
        {onGoTo && <button type="button" className="btn ghost small" onClick={onGoTo}>{t('markupGoToLine', { n: p.line })}</button>}
      </div>
      <p className="passage-instruction">{p.input.instruction}</p>
      <PassageText body={p.input.body} box={p.input.box} mode="answers" blanks={p.input.blanks} />
      {p.input.kind === 'written' && p.input.answer && (
        <details className="passage-model"><summary>{t('passageModelAnswer')}</summary><div className="passage-body">{p.input.answer}</div></details>
      )}
      <PassageExplanation blanks={p.input.blanks} explanation={p.input.explanation} />
      {problems.map((x) => <div key={x} className="notice error small">{problemText(t, x)}</div>)}
      {check?.duplicateOf && (
        <div className="notice info small">
          {t('passageDuplicate')} <a href={`#/bank/passages/${check.duplicateOf}`}>#{check.duplicateOf}</a>
        </div>
      )}
    </li>
  );
}

export function PassageAddPage({ query }: { query: URLSearchParams }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const tab = query.get('tab') === 'ocr' ? 'ocr' : query.get('tab') === 'form' ? 'form' : 'markup';
  const { data, error, reload, setData } = useLoad(() => Promise.all([api.bank.classes(), api.bank.topics(), api.bank.sources().catch(() => [])]));
  const [text, setText] = useState(() => stored(MARKUP_KEY, ''));
  // Where passages without @class, @subject, @chapter or @topic go; the topic also picks the guide.
  const [place, setPlace] = useState<{ classId?: number; subjectId?: number; chapterId?: number; topicId?: number }>(() => stored(PLACE_KEY, {}));
  const [preview, setPreview] = useState<{ passages: ParsedPassage[]; checks: PassageCheck[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => store(MARKUP_KEY, text), [text]);
  useEffect(() => store(PLACE_KEY, place), [place]);

  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, topics, sources] = data;
  const klass = classes.find((k) => k.id === place.classId) ?? classes.find((k) => /\b(11|12)\b/.test(k.name)) ?? classes[0];
  const subject = klass?.subjects.find((s) => s.id === place.subjectId) ?? klass?.subjects.find((s) => /english/i.test(s.name)) ?? klass?.subjects[0];
  const chapter = subject?.chapters.find((h) => h.id === place.chapterId);
  const topic = subject?.topics.find((x) => x.id === place.topicId);
  const guide = passageGuide(classes, klass?.id, subject?.id, { chapterId: chapter?.id, topicId: topic?.id });

  const show = async (classList = classes) => {
    setNote(null);
    const { passages } = parsePassages(text, classList, { classId: klass?.id, subjectId: subject?.id, chapterId: chapter?.id, topicId: topic?.id });
    const ready = passages.filter((p) => !p.problems.some((x) => /^(unknown_|class$|subject$)/.test(x)));
    let checks: PassageCheck[] = passages.map(() => ({ problems: [], duplicateOf: null }));
    if (ready.length) {
      setBusy(true);
      try {
        const results: PassageCheck[] = [];
        for (let i = 0; i < ready.length; i += 40) results.push(...await api.passages.check(ready.slice(i, i + 40).map((p) => p.input)));
        checks = passages.map((p) => results[ready.indexOf(p)] ?? { problems: [], duplicateOf: null });
      } catch {
        setNote(t('genericError'));
      }
      setBusy(false);
    }
    setPreview({ passages, checks });
  };

  // Topics the markup names that the subject does not have yet, made in one go.
  // Chapters (papers) and topics the markup names that the subject does not have yet, made in one go.
  const missingOf = (prefix: string) => (preview ? [...new Map(preview.passages.flatMap((p) => p.problems.filter((x) => x.startsWith(prefix))
    .map((x) => [`${p.input.subjectId}:${x.slice(prefix.length)}`, { subjectId: p.input.subjectId, name: x.slice(prefix.length) }] as const))).values()] : []);
  const missingTopics = missingOf('unknown_topic:');
  const missingChapters = missingOf('unknown_chapter:');
  const missing = [...missingChapters, ...missingTopics];
  const makeTopics = async () => {
    setBusy(true);
    try {
      const known = (e: unknown) => { if (!(e instanceof ApiError && e.status === 409)) throw e; };
      for (const m of missingChapters) await api.bank.createChapter(m.subjectId, m.name).catch(known);
      for (const m of missingTopics) await api.bank.createSubjectTopic(m.subjectId, m.name).catch(known);
      const fresh = await api.bank.classes();
      setData([fresh, topics, sources]);
      await show(fresh);
    } catch {
      setNote(t('genericError'));
    }
    setBusy(false);
  };

  const savable = preview ? preview.passages.filter((p, i) => !p.problems.length && !preview.checks[i].problems.length && !preview.checks[i].duplicateOf) : [];
  const save = async () => {
    if (!preview || !savable.length) return;
    setBusy(true);
    try {
      let saved = 0;
      for (let i = 0; i < savable.length; i += 40) saved += (await api.passages.saveAll(savable.slice(i, i + 40).map((p) => p.input))).saved.length;
      setNote(t('passageSaved', { n: num(saved) }));
      if (saved === preview.passages.length) {
        setText('');
        setPreview(null);
      } else {
        await show();
      }
    } catch {
      setNote(t('genericError'));
    }
    setBusy(false);
  };

  const goToLine = (line: number) => {
    const el = area.current;
    if (!el) return;
    const at = text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(at, at);
    el.scrollTop = Math.max(0, (line - 3) * (el.scrollHeight / Math.max(1, text.split('\n').length)));
  };
  const copyGuide = async () => {
    try {
      await navigator.clipboard.writeText(guide);
      setCopied(true);
      setTimeout(() => setCopied(false), 4000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="passages-add">
      <div className="page-head">
        <div>
          <h1>{t('passageAdd')}</h1>
          <p className="muted small">{t(tab === 'ocr' ? 'passageOcrPageHint' : tab === 'form' ? 'passageFormHint' : 'passageMarkupHint')}</p>
        </div>
        <a className="btn ghost" href="#/bank/passages">← {t('navPassages')}</a>
      </div>
      <nav className="tabs add-tabs">
        <a href="#/bank/passages/add" className={tab === 'markup' ? 'tab on' : 'tab'}>{t('addTabMarkup')}</a>
        <a href="#/bank/passages/add?tab=form" className={tab === 'form' ? 'tab on' : 'tab'}>{t('addTabForm')}</a>
        <a href="#/bank/passages/add?tab=ocr" className={tab === 'ocr' ? 'tab on' : 'tab'}>{t('addTabOcr')}</a>
      </nav>
      {tab === 'ocr' ? (
        <OcrTab mode="passages" classes={classes} topics={topics} sources={sources} classId={klass?.id} subjectId={subject?.id}
          onToMarkup={async (markup) => {
            if (text.trim() && !await ask({ message: t('replaceConfirm', { v: t('addTabMarkup') }) })) return;
            setText(markup);
            setPreview(null);
            navigate('/bank/passages/add');
          }} />
      ) : (
        <>
          <div className="markup-kind">
            <select aria-label={t('className')} value={klass?.id ?? ''} onChange={(e) => setPlace({ classId: Number(e.target.value) })}>
              {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
            <select aria-label={t('subjectName')} value={subject?.id ?? ''} onChange={(e) => setPlace({ classId: klass?.id, subjectId: Number(e.target.value) })}>
              {klass?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {tab === 'markup' && subject && (
              <>
                <select aria-label={t('chapterName')} value={chapter?.id ?? ''} onChange={(e) => setPlace({ ...place, chapterId: Number(e.target.value) || undefined })}>
                  <option value="">{t('passageChapterAny')}</option>
                  {subject.chapters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
                <select aria-label={t('subjectTopics')} value={topic?.id ?? ''} onChange={(e) => setPlace({ ...place, topicId: Number(e.target.value) || undefined })}>
                  <option value="">{t('passageTopicAuto')}</option>
                  {subject.topics.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </>
            )}
            <small className="muted">{t(tab === 'form' ? 'passageFormPlaceHint' : topic ? 'passageTopicGuideHint' : 'passagePlaceHint', { v: topic?.name ?? '' })}</small>
          </div>
          {tab === 'form' ? (
            <PassageForm classes={classes} classId={klass?.id} subjectId={subject?.id} onProblem={(code) => problemText(t, code)} />
          ) : (
        <div className="markup-tab">
          <div className="toolbar markup-actions">
            <button type="button" className="btn small" onClick={copyGuide}>{copied ? t('guideCopiedShort') : t('passageCopyGuide')}</button>
            {!text.trim() && <button type="button" className="btn ghost small" onClick={() => setText(PASSAGE_SAMPLE)}>{t('markupSample')}</button>}
            {text.trim() && (
              <button type="button" className="btn ghost small danger"
                onClick={async () => { if (await ask({ message: t('markupClearConfirm'), tone: 'danger' })) { setText(''); setPreview(null); } }}>
                {t('markupClear')}
              </button>
            )}
          </div>
          {copied && <div className="notice info">{t('passageGuideCopied')}</div>}
          <details className="markup-rules">
            <summary>{t('markupRules')}</summary>
            <pre>{guide}</pre>
          </details>
          <textarea ref={area} className="markup-input" rows={18} spellCheck={false} value={text} placeholder={PASSAGE_SAMPLE}
            onChange={(e) => { setText(e.target.value); setPreview(null); }} />
          <div className="actions">
            <button type="button" className="btn primary" disabled={!text.trim() || busy} onClick={() => show()}>{t('preview')}</button>
            {preview && savable.length > 0 && (
              <button type="button" className="btn primary" disabled={busy} onClick={save}>{t('passageSaveN', { n: num(savable.length) })}</button>
            )}
            {missing.length > 0 && (
              <button type="button" className="btn" disabled={busy} onClick={makeTopics}>
                {t('passageMakeTopics', { v: missing.map((m) => m.name).join(', ') })}
              </button>
            )}
          </div>
          {note && <div className="notice info">{note}</div>}
          {preview && (preview.passages.length === 0
            ? <div className="notice error">{t('passageMarkupNone')}</div>
            : (
              <ol className="passage-previews">
                {preview.passages.map((p, i) => <PassagePreview key={i} p={p} check={preview.checks[i]} onGoTo={() => goToLine(p.line)} />)}
              </ol>
            ))}
        </div>
          )}
        </>
      )}
    </section>
  );
}

export function PassageBankPage({ passageId }: { passageId: number }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data, error, reload } = useLoad(() => Promise.all([api.passages.get(passageId), api.bank.classes()]), [passageId]);
  const [editing, setEditing] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [p, classes] = data as [PassageDetail, ClassNode[]];

  const save = async () => {
    if (editing === null) return;
    const parsed = parsePassages(editing, classes, { classId: p.classId, subjectId: p.subjectId }).passages;
    if (parsed.length !== 1) return setProblems([t('passageEditOne')]);
    if (parsed[0].problems.length) return setProblems(parsed[0].problems.map((x) => problemText(t, x)));
    setBusy(true);
    try {
      await api.passages.update(p.id, parsed[0].input);
      setEditing(null);
      setProblems([]);
      reload();
    } catch (e) {
      const body = e instanceof ApiError ? e.body : {};
      setProblems(e instanceof ApiError && e.code === 'duplicate' ? [`${t('passageDuplicate')} #${body.duplicateOf}`]
        : Array.isArray(body.problems) ? (body.problems as string[]).map((x) => problemText(t, x)) : [t('genericError')]);
    }
    setBusy(false);
  };
  const remove = async () => {
    if (!await ask({ message: t('passageDeleteConfirm'), tone: 'danger' })) return;
    const { archived } = await api.passages.remove(p.id);
    if (archived) reload();
    else navigate('/bank/passages');
  };

  return (
    <section className="passage-page">
      <div className="page-head">
        <div>
          <h1>{p.number !== null ? `${num(p.number)}. ` : ''}{p.topicName ?? t(`passageKind_${p.kind}`)}</h1>
          <p className="muted small">{[p.className, p.subjectName, p.chapterName].filter(Boolean).join(' › ')} · {t('passageMarks', { n: num(p.marks) })}</p>
        </div>
        <a className="btn ghost" href={href('/bank/passages', { class: p.classId, subject: p.subjectId })}>← {t('navPassages')}</a>
      </div>
      {p.archived && <div className="notice info">{t('passageIsArchived')}</div>}
      {editing === null ? (
        <div className="card">
          <p className="passage-instruction">{p.instruction}</p>
          <PassageText body={p.body} box={p.box} mode="answers" blanks={p.blanks} />
          {p.kind === 'written' && <><h3>{t('passageModelAnswer')}</h3><div className="passage-body">{p.answer}</div></>}
          <PassageExplanation blanks={p.blanks} explanation={p.explanation} />
          <div className="actions">
            <button type="button" className="btn" onClick={() => setEditing(passageToMarkup(p))}>{t('edit')}</button>
            <a className="btn ghost" href={`#/english/new?passage=${p.id}`}>{t('passagePractise')}</a>
            {p.archived
              ? <button type="button" className="btn ghost" onClick={async () => { await api.passages.restore(p.id); reload(); }}>{t('restore')}</button>
              : <button type="button" className="btn ghost danger" onClick={remove}>{t('delete')}</button>}
            {p.attemptCount > 0 && <span className="muted small">{t('passageSatN', { n: num(p.attemptCount) })}</span>}
          </div>
        </div>
      ) : (
        <div className="card">
          <textarea className="markup-input" rows={20} spellCheck={false} value={editing} onChange={(e) => setEditing(e.target.value)} />
          {problems.map((x) => <div key={x} className="notice error small">{x}</div>)}
          <div className="actions">
            <button type="button" className="btn primary" disabled={busy} onClick={save}>{t('save')}</button>
            <button type="button" className="btn ghost" onClick={() => { setEditing(null); setProblems([]); }}>{t('cancel')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
