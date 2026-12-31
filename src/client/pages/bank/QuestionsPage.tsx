import { useEffect, useState, type FormEvent } from 'react';
import type { ClassNode } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal, MultiSelect, Pagination, PlacementSelect, placementText, type Placement } from '../../components';
import { useI18n } from '../../i18n';
import { plainText } from '../../questionText';
import { href, navigate } from '../../router';
import { sourceName } from './SourcesPage';

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

/**
 * The bank's questions. Nothing loads until the admin searches: opening the page with no filters in the address
 * shows only the filters, and the Search button applies the text and the page size. A link with filters
 * (from a question's or subject's page) loads at once.
 */
export function QuestionsPage({ query, canEdit }: { query: URLSearchParams; canEdit: boolean }) {
  const { t, num } = useI18n();
  const queryKey = query.toString();
  const searched = queryKey !== '';
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(query.get('size')) || DEFAULT_PAGE_SIZE));
  const { data: page, error, reload } = useLoad(() => {
    if (!searched) return Promise.resolve(null);
    const asked = new URLSearchParams(query);
    asked.set('size', String(pageSize));
    return api.bank.questions(asked);
  }, [queryKey]);
  const { data: classes, reload: reloadClasses } = useLoad(api.bank.classes);
  const { data: topics } = useLoad(api.bank.topics);
  const { data: sources } = useLoad(api.bank.sources);
  const [search, setSearch] = useState(query.get('search') ?? '');
  const [size, setSize] = useState(String(pageSize));
  const [selected, setSelected] = useState<number[]>([]);
  const [moving, setMoving] = useState(false);

  useEffect(() => setSelected([]), [queryKey]);

  const setFilters = (change: Record<string, string | number | null>) =>
    navigate('/bank/questions', { ...Object.fromEntries(query), ...change, page: null });
  const goToPage = (p: number) => navigate('/bank/questions', { ...Object.fromEntries(query), page: p > 1 ? p : null });
  const runSearch = (event: FormEvent) => {
    event.preventDefault();
    const n = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(Number(size)) || DEFAULT_PAGE_SIZE));
    setSize(String(n));
    setFilters({ search: search.trim() || null, size: n });
  };
  const setFilter = (key: string, value: string | number | null) => setFilters({ [key]: value });
  const idsOf = (key: string) => (query.get(key) ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0);
  const setIds = (key: string, ids: number[]) => setFilter(key, ids.join(','));
  const topicIds = idsOf('topic');
  const sourceIds = idsOf('source');
  const subjectIds = idsOf('subject');
  const chapterIds = idsOf('chapter');
  const subjectTopicIds = idsOf('stopic');
  const classId = Number(query.get('class')) || null;

  // Subjects of the chosen class, or of every class (named with their class) when none is chosen.
  const shownClasses = (classes ?? []).filter((k) => !classId || k.id === classId);
  const subjects = shownClasses.flatMap((k) => k.subjects.map((s) => ({ ...s, className: k.name })));
  const subjectItems = [
    { id: -1, label: t('noSubject') },
    ...subjects.map((s) => ({ id: s.id, label: classId ? s.name : `${s.className} › ${s.name}`, count: s.questionCount })),
  ];
  const chapterSubjects = subjectIds.some((id) => id > 0) ? subjects.filter((s) => subjectIds.includes(s.id)) : subjects;
  const chapterItems = [
    { id: -1, label: t('noChapter') },
    ...chapterSubjects.flatMap((s) => s.chapters.map((h) => ({ id: h.id, label: `${s.name} › ${h.name}`, count: h.questionCount }))),
  ];
  // Topics of the chosen subjects, or of every shown subject; the same name in two subjects shows its subject.
  const subjectTopicItems = [
    { id: -1, label: t('noSubjectTopic') },
    ...chapterSubjects.flatMap((s) => s.topics.map((x) => ({ id: x.id, label: `${s.name} › ${x.name}`, count: x.questionCount }))),
  ];
  const topicItems = (topics ?? []).map((x) => ({ id: x.id, label: x.name, count: x.questionCount }));
  const sourceItems = [
    { id: -1, label: t('unknownSource') },
    ...(sources ?? []).map((x) => ({ id: x.id, label: sourceName(x), count: x.questionCount })),
  ];
  const chip = (key: string, ids: number[], items: { id: number; label: string }[]) =>
    ids.map((id) => ({ key, ids, id, label: items.find((x) => x.id === id)?.label }));
  const chips = [
    ...chip('subject', subjectIds, subjectItems),
    ...chip('chapter', chapterIds, chapterItems),
    ...chip('stopic', subjectTopicIds, subjectTopicItems),
    ...chip('topic', topicIds, topicItems),
    ...chip('source', sourceIds, sourceItems),
  ].filter((c) => c.label);

  const pageIds = page?.items.map((q) => q.id) ?? [];
  const toggle = (id: number) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navQuestions')}</h1>
          {page && <span className="muted small">{t('questionsN', { n: page.total })}</span>}
        </div>
        {canEdit && <a className="btn primary" href="#/bank/questions/new">+ {t('newQuestion')}</a>}
      </div>

      <form className="search-row" onSubmit={runSearch}>
        <input type="search" placeholder={t('searchQuestions')} aria-label={t('searchQuestions')}
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="page-size-field">
          <span className="muted small">{t('perPageLabel')}</span>
          <input type="number" min={1} max={MAX_PAGE_SIZE} value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
        <button type="submit" className="btn primary">{t('search')}</button>
        {/* The typed text goes into the PDF even before the list has caught up with it. */}
        <a
          className={page && page.total > 0 ? 'btn' : 'btn disabled'}
          aria-disabled={!page || page.total === 0}
          href={href('/bank/questions/print', { ...Object.fromEntries(query), search: search.trim(), page: null })}
        >
          🖨 {t('printPdfN', { n: page?.total ?? 0 })}
        </a>
      </form>

      <div className="toolbar filters">
        <select value={classId ?? ''} onChange={(e) => setFilters({ class: e.target.value, subject: null, chapter: null, stopic: null })}>
          <option value="">{t('allClasses')}</option>
          {classes?.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <MultiSelect
          label={t('subjectName')}
          allLabel={t('allSubjects')}
          searchLabel={t('search')}
          items={subjectItems}
          selected={subjectIds}
          onChange={(ids) => setFilters({ subject: ids.join(','), chapter: null, stopic: null })}
        />
        <MultiSelect
          label={t('chapterName')}
          allLabel={t('allChapters')}
          searchLabel={t('search')}
          items={chapterItems}
          selected={chapterIds}
          onChange={(ids) => setIds('chapter', ids)}
        />
        <MultiSelect
          label={t('subjectTopics')}
          allLabel={t('allSubjectTopics')}
          searchLabel={t('searchSubjectTopics')}
          items={subjectTopicItems}
          selected={subjectTopicIds}
          onChange={(ids) => setIds('stopic', ids)}
        />
        <select value={query.get('type') ?? ''} onChange={(e) => setFilter('type', e.target.value)}>
          <option value="">{t('allTypes')}</option>
          <option value="mcq">{t('typeMcq')}</option>
          <option value="written">{t('typeWritten')}</option>
        </select>
        <MultiSelect
          label={t('navBankTopics')}
          allLabel={t('allTopicsFilter')}
          searchLabel={t('searchTopics')}
          items={topicItems}
          selected={topicIds}
          onChange={(ids) => setIds('topic', ids)}
        />
        <MultiSelect
          label={t('navSources')}
          allLabel={t('allSourcesFilter')}
          searchLabel={t('searchSources')}
          items={sourceItems}
          selected={sourceIds}
          onChange={(ids) => setIds('source', ids)}
        />
        {canEdit && (
          <select value={query.get('status') ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">{t('statusActive')}</option>
            <option value="archived">{t('statusArchived')}</option>
          </select>
        )}
      </div>
      {chips.length > 0 && (
        <div className="filter-chips">
          {chips.map((c) => (
            <button
              key={`${c.key}-${c.id}`}
              type="button"
              className="chip removable"
              onClick={() => setIds(c.key, c.ids.filter((x) => x !== c.id))}
            >
              {c.label} <span aria-hidden="true">✕</span>
            </button>
          ))}
          <button type="button" className="link small" onClick={() => navigate('/bank/questions', {
            search: query.get('search'), type: query.get('type'), status: query.get('status'), class: query.get('class'), size: query.get('size'),
          })}>
            {t('clearFilters')}
          </button>
        </div>
      )}

      {canEdit && page && page.items.length > 0 && (
        <div className="bulk-bar card">
          <label>
            <input
              type="checkbox"
              checked={pageIds.length > 0 && pageIds.every((id) => selected.includes(id))}
              onChange={(e) => setSelected(e.target.checked ? pageIds : [])}
            />
            {t('selectedN', { n: selected.length })}
          </label>
          <button type="button" className="btn primary small" disabled={!selected.length} onClick={() => setMoving(true)}>
            {t('moveQuestions')}
          </button>
        </div>
      )}

      {!searched ? <div className="empty"><p>{t('questionsSearchFirst')}</p></div>
        : error ? <LoadError onRetry={reload} /> : !page ? <Loading /> : page.items.length === 0 ? (
        <div className="empty"><p>{t('noQuestions')}</p></div>
      ) : (
        <>
          <ul className="question-rows">
            {page.items.map((q) => (
              <li key={q.id} className={canEdit ? 'selectable' : undefined}>
                {canEdit && (
                  <input type="checkbox" className="row-check" aria-label={`#${q.id}`}
                    checked={selected.includes(q.id)} onChange={() => toggle(q.id)} />
                )}
                <a className="card question-row" href={`#/bank/questions/${q.id}`}>
                  <div className="question-row-head">
                    <span className="muted small mono">#{q.id}</span>
                    <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
                    {q.archived && <span className="badge expired">{t('statusArchived')}</span>}
                    <span className="muted small placement-line">{placementText(q.className, q.subjectName, q.chapterName)}</span>
                    <span className="muted small push-right">{t('sourcesN', { n: q.sourceCount })}</span>
                  </div>
                  <p className="question-row-prompt">{plainText(q.prompt)}</p>
                  {q.subjectTopics.length + q.topics.length > 0 && (
                    <div className="chips">
                      {q.subjectTopics.slice(0, 3).map((name) => <span key={`s-${name}`} className="chip subject-topic-chip">{name}</span>)}
                      {q.subjectTopics.length > 3 && <span className="chip subject-topic-chip">+{num(q.subjectTopics.length - 3)}</span>}
                      {q.topics.slice(0, 4).map((name) => <span key={name} className="chip">{name}</span>)}
                      {q.topics.length > 4 && <span className="chip">+{num(q.topics.length - 4)}</span>}
                    </div>
                  )}
                </a>
              </li>
            ))}
          </ul>
          <Pagination page={page.page} pageSize={page.pageSize} total={page.total} onPage={goToPage} />
        </>
      )}

      {moving && classes && (
        <MoveDialog
          classes={classes}
          questionIds={selected}
          startClassId={classId ?? classes[0]?.id ?? null}
          onClose={() => setMoving(false)}
          onMoved={() => {
            setMoving(false);
            setSelected([]);
            reload();
            reloadClasses();
          }}
        />
      )}
    </section>
  );
}

function MoveDialog({ classes, questionIds, startClassId, onClose, onMoved }: {
  classes: ClassNode[];
  questionIds: number[];
  startClassId: number | null;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { t } = useI18n();
  const [placement, setPlacement] = useState<Placement>({ classId: startClassId, subjectId: null, chapterId: null });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!placement.classId) return;
    setSaving(true);
    setMessage(null);
    try {
      await api.bank.moveQuestions({ questionIds, classId: placement.classId, subjectId: placement.subjectId, chapterId: placement.chapterId });
      onMoved();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'invalid_placement' ? t('invalidPlacement') : t('genericError'));
      setSaving(false);
    }
  };

  return (
    <Modal title={t('moveTitle', { n: questionIds.length })} onClose={onClose} wide>
      <form className="modal-form" onSubmit={submit}>
        <p className="muted small">{t('moveHint')}</p>
        <PlacementSelect classes={classes} value={placement} onChange={setPlacement} />
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving || !placement.classId}>
            {saving ? t('saving') : t('moveQuestions')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
