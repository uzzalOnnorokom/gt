import { type FormEvent, useState } from 'react';
import type { BankTopic, ClassNode, ConceptDetail, ConceptSeriesSummary, ConceptSummary } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useConfirm } from '../confirm';
import { useI18n } from '../i18n';
import { navigate } from '../router';

// Concept series (migration 0018): concepts read in a set order. Everyone reads them under Practice
// (#/concepts/series/<id>); the Series menu, given with the Concept menu, makes and orders them (#/bank/series/...).

const base = (canEdit: boolean) => (canEdit ? '/bank/concepts' : '/concepts');
const seriesBase = (canEdit: boolean) => (canEdit ? '/bank/series' : '/concepts/series');

/** A concept's link when read inside a series, so its page shows previous and next. */
export const inSeries = (canEdit: boolean, conceptId: number, seriesId: number) =>
  `#${base(canEdit)}/${conceptId}?series=${seriesId}`;

function Progress({ read, total }: { read: number; total: number }) {
  const { t, num } = useI18n();
  const percent = total ? (read / total) * 100 : 0;
  return (
    <div className="series-progress">
      <div className="meter good" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
      <span className="muted small">{t('seriesReadOf', { a: num(read), n: num(total) })}</span>
    </div>
  );
}

function SeriesCards({ series, canEdit }: { series: ConceptSeriesSummary[]; canEdit: boolean }) {
  const { t, num } = useI18n();
  return (
    <ul className="series-cards">
      {series.map((s) => (
        <li key={s.id}>
          <a className="card series-card" href={`#${seriesBase(canEdit)}/${s.id}`}>
            <strong>{s.title}</strong>
            <span className="muted small">{s.className} · {t('seriesConceptsN', { n: num(s.conceptCount) })}</span>
            <Progress read={s.readCount} total={s.conceptCount} />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The series at the top of the students' concept list. Nothing shows while there are none. */
export function SeriesStrip({ classId }: { classId: number | null }) {
  const { t } = useI18n();
  const { data: series } = useLoad(() => api.concepts.series(classId), [classId]);
  if (!series || series.length === 0) return null;
  return (
    <section className="series-strip">
      <div className="series-strip-head"><h2>{t('seriesHeading')}</h2></div>
      <SeriesCards series={series} canEdit={false} />
    </section>
  );
}

/** The Series menu: every series, by class, and a new one. */
export function SeriesListPage() {
  const { t } = useI18n();
  const [classId, setClassId] = useState(0);
  const { data: classes } = useLoad(api.bank.classes);
  const { data: series, error, reload } = useLoad(() => api.concepts.series(classId || null), [classId]);
  return (
    <section className="series-list-page">
      <div className="page-head">
        <div>
          <h1>{t('navSeries')}</h1>
          <p className="muted small">{t('seriesMenuHint')}</p>
        </div>
        <div className="actions">
          <a className="btn primary" href="#/bank/series/new">+ {t('newSeries')}</a>
        </div>
      </div>
      {classes && classes.length > 1 && (
        <div className="card concept-filters">
          <select aria-label={t('className')} value={classId} onChange={(e) => setClassId(Number(e.target.value))}>
            <option value={0}>{t('allClasses')}</option>
            {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </div>
      )}
      {error ? <LoadError onRetry={reload} /> : !series ? <Loading />
        : series.length === 0 ? <div className="empty"><p>{t('noSeries')}</p></div>
        : <SeriesCards series={series} canEdit />}
    </section>
  );
}

export function SeriesPage({ seriesId, canEdit }: { seriesId: number; canEdit: boolean }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const { data: series, error, reload } = useLoad(() => api.concepts.seriesGet(seriesId), [seriesId]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (error) return <LoadError onRetry={reload} />;
  if (!series) return <Loading />;

  const next = series.concepts.find((c) => !c.read) ?? series.concepts[0];
  const started = series.readCount > 0;

  // An exam of every MCQ linked to the series' concepts, about a minute each, started at once.
  const practise = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const count = Math.min(200, series.mcqCount);
      const { id } = await api.createExam({
        title: series.title, classId: series.classId, questionType: 'mcq', timed: true,
        questionCount: count, durationMinutes: Math.min(240, count), negativeMarks: 0, questionSetMode: 'fixed', maxAttempts: null,
        subjectIds: [], chapterIds: [], topicIds: [], sourceIds: [], seriesId: series.id,
      });
      const { attemptId } = await api.startAttempt(id);
      navigate(`/attempt/${attemptId}`);
    } catch {
      setMessage(t('genericError'));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!await ask({ message: t('deleteSeriesConfirm', { name: series.title }), tone: 'danger' })) return;
    try {
      await api.concepts.removeSeries(series.id);
      navigate('/bank/series');
    } catch {
      setMessage(t('genericError'));
    }
  };

  return (
    <section className="series-page">
      <a className="back-link" href={`#${canEdit ? '/bank/series' : '/concepts'}`}>← {t('backToList')}</a>
      <div className="page-head">
        <div className="title-line">
          <h1>{series.title}</h1>
          <span className="muted small">{series.className} · {t('seriesConceptsN', { n: num(series.conceptCount) })}</span>
        </div>
        {canEdit && (
          <div className="actions">
            <a className="btn ghost" href={`#/bank/series/${series.id}/edit`}>{t('edit')}</a>
            <button type="button" className="btn ghost danger" onClick={remove}>{t('delete')}</button>
          </div>
        )}
      </div>
      {message && <div className="notice error">{message}</div>}
      {series.description && <p className="series-description">{series.description}</p>}
      <div className="card series-start">
        <Progress read={series.readCount} total={series.conceptCount} />
        {next && (
          <a className="btn primary" href={inSeries(canEdit, next.id, series.id)}>
            {started && series.readCount < series.conceptCount ? t('seriesContinue') : t('seriesStart')} →
          </a>
        )}
      </div>
      {series.concepts.length === 0 ? <p className="muted">{t('seriesEmpty')}</p> : (
        <ol className="series-list">
          {series.concepts.map((c) => (
            <li key={c.id} className={c.read ? 'card series-item read' : 'card series-item'}>
              <span className="series-number">{c.read ? '✓' : num(c.position)}</span>
              <a href={inSeries(canEdit, c.id, series.id)}>{c.title}</a>
              {c.questionCount > 0 && <span className="muted small">{t('seriesItemQuestions', { n: num(c.questionCount) })}</span>}
            </li>
          ))}
        </ol>
      )}
      {series.mcqCount > 0 && (
        <div className="card concept-practice">
          <span>{t('seriesPractiseHint', { n: num(series.mcqCount) })}</span>
          <button type="button" className="btn primary" disabled={busy} onClick={practise}>
            {t('practiseConcept', { n: num(Math.min(200, series.mcqCount)) })}
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * On a concept's page: in a series (?series=), a bar with its place and previous and next, where "next" also marks
 * it read; otherwise the series it belongs to. Then the related concepts.
 */
export function ConceptSeriesNav({ concept, seriesId, canEdit }: {
  concept: ConceptDetail;
  seriesId: number | null;
  canEdit: boolean;
}) {
  const { t, num } = useI18n();
  const [read, setRead] = useState(concept.read);
  const place = concept.series.find((s) => s.id === seriesId) ?? null;

  const mark = async (value: boolean) => {
    setRead(value);
    try {
      await api.concepts.markRead(concept.id, value);
    } catch {
      setRead(!value);
    }
  };
  const goNext = async () => {
    if (!read) await mark(true);
    navigate(place?.nextId ? `${base(canEdit)}/${place.nextId}` : `${seriesBase(canEdit)}/${place!.id}`,
      place?.nextId ? { series: place.id } : undefined);
  };

  return (
    <>
      <div className="card concept-read">
        <label className="read-toggle">
          <input type="checkbox" checked={read} onChange={(e) => mark(e.target.checked)} />
          {t('conceptRead')}
        </label>
        {place && (
          <div className="series-nav">
            {place.prevId
              ? <a className="btn ghost" href={inSeries(canEdit, place.prevId, place.id)}>← {t('prev')}</a>
              : <span />}
            <button type="button" className="btn primary" onClick={goNext}>
              {place.nextId ? t('readNext') : t('readFinish')} →
            </button>
          </div>
        )}
      </div>
      {!place && concept.series.length > 0 && (
        <p className="muted small concept-in-series">
          {t('conceptInSeries')}{' '}
          {concept.series.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ' · '}
              <a href={inSeries(canEdit, concept.id, s.id)}>{s.title}</a> ({num(s.position)}/{num(s.count)})
            </span>
          ))}
        </p>
      )}
      {concept.related.length > 0 && (
        <section className="card related-concepts">
          <h2>{t('relatedConcepts')}</h2>
          <ul>
            {concept.related.map((r) => <li key={r.id}><a href={`#${base(canEdit)}/${r.id}`}>{r.title}</a></li>)}
          </ul>
        </section>
      )}
    </>
  );
}

/** The bar above a concept read in a series: the series and the place in it. */
export function SeriesBar({ concept, seriesId, canEdit }: { concept: ConceptDetail; seriesId: number | null; canEdit: boolean }) {
  const { num } = useI18n();
  const place = concept.series.find((s) => s.id === seriesId);
  if (!place) return null;
  return (
    <a className="series-bar" href={`#${seriesBase(canEdit)}/${place.id}`}>
      <span>📚 {place.title}</span>
      <strong>{num(place.position)}/{num(place.count)}</strong>
    </a>
  );
}

/** Makes or changes a series: its details, then its concepts in order. */
export function SeriesFormPage({ seriesId }: { seriesId?: number }) {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(async () => {
    const [classes, topics, series] = await Promise.all([
      api.bank.classes(), api.bank.topics(), seriesId ? api.concepts.seriesGet(seriesId) : Promise.resolve(null),
    ]);
    return { classes, topics, series };
  }, [seriesId]);
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  return <SeriesForm classes={data.classes} topics={data.topics} series={data.series} />;
}

type Item = { id: number; title: string };

function SeriesForm({ classes, topics, series }: {
  classes: ClassNode[];
  topics: BankTopic[];
  series: (ConceptSeriesSummary & { concepts: Item[] }) | null;
}) {
  const { t, num } = useI18n();
  const [title, setTitle] = useState(series?.title ?? '');
  const [description, setDescription] = useState(series?.description ?? '');
  const [classId, setClassId] = useState(series?.classId ?? classes[0]?.id ?? 0);
  const [items, setItems] = useState<Item[]>(series?.concepts.map((c) => ({ id: c.id, title: c.title })) ?? []);
  const [search, setSearch] = useState('');
  // Narrow the concepts to add by subject, chapter and tag, beside the search.
  const [subjectId, setSubjectId] = useState(0);
  const [chapterId, setChapterId] = useState(0);
  const [tagId, setTagId] = useState(0);
  const [found, setFound] = useState<ConceptSummary[] | null>(null);
  const subjects = classes.find((k) => k.id === classId)?.subjects ?? [];
  const chapters = subjects.find((s) => s.id === subjectId)?.chapters ?? [];
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const find = async (event?: { preventDefault: () => void },
    filters = { subject: subjectId, chapter: chapterId, tag: tagId }) => {
    event?.preventDefault();
    const query = new URLSearchParams({ class: String(classId), size: '100' });
    if (search.trim()) query.set('search', search.trim());
    if (filters.subject) query.set('subject', String(filters.subject));
    if (filters.chapter) query.set('chapter', String(filters.chapter));
    if (filters.tag) query.set('tag', String(filters.tag));
    setFound((await api.concepts.list(query)).items);
  };
  // A changed filter searches again at once.
  const filter = (change: Partial<{ subject: number; chapter: number; tag: number }>) => {
    const next = { subject: subjectId, chapter: chapterId, tag: tagId, ...change };
    if ('subject' in change) next.chapter = 0;
    setSubjectId(next.subject);
    setChapterId(next.chapter);
    setTagId(next.tag);
    void find(undefined, next);
  };
  const move = (i: number, by: number) => {
    const next = [...items];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setItems(next);
  };
  const changeClass = (id: number) => {
    // A series holds concepts of its own class only.
    setClassId(id);
    setItems([]);
    setFound(null);
    setSubjectId(0);
    setChapterId(0);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    const input = { title: title.trim(), description: description.trim() || null, classId, conceptIds: items.map((x) => x.id) };
    try {
      if (series) {
        await api.concepts.updateSeries(series.id, input);
        navigate(`/bank/series/${series.id}`);
      } else {
        const { id } = await api.concepts.createSeries(input);
        navigate(`/bank/series/${id}`);
      }
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('seriesDuplicate') : t('genericError'));
      setSaving(false);
    }
  };

  const inList = new Set(items.map((x) => x.id));
  return (
    <form className="series-form" onSubmit={save}>
      <a className="back-link" href={series ? `#/bank/series/${series.id}` : '#/bank/series'}>← {t('backToList')}</a>
      <div className="page-head"><h1>{series ? t('editSeries') : t('newSeries')}</h1></div>
      <div className="card form-card">
        <label className="field">
          <span>{t('seriesTitle')}</span>
          <input type="text" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('seriesDescription')} ({t('reqOptional')})</span>
          <textarea rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('className')}</span>
          <select value={classId} onChange={(e) => changeClass(Number(e.target.value))}>
            {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
      </div>
      <div className="card form-card">
        <h2>{t('seriesOrder')} ({num(items.length)})</h2>
        {items.length === 0 ? <p className="muted small">{t('seriesOrderEmpty')}</p> : (
          <ol className="series-order">
            {items.map((x, i) => (
              <li key={x.id}>
                <span className="series-number">{num(i + 1)}</span>
                <span className="series-order-title">{x.title}</span>
                <button type="button" className="btn ghost small" disabled={i === 0} aria-label={t('moveUp')} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="btn ghost small" disabled={i === items.length - 1} aria-label={t('moveDown')} onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="btn ghost small danger" aria-label={t('remove')} onClick={() => setItems(items.filter((y) => y.id !== x.id))}>✕</button>
              </li>
            ))}
          </ol>
        )}
        <div className="toolbar series-filters">
          <input type="search" placeholder={t('searchConcepts')} value={search} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void find(e); }} />
          {subjects.length > 0 && (
            <select aria-label={t('subjectName')} value={subjectId} onChange={(e) => filter({ subject: Number(e.target.value) })}>
              <option value={0}>{t('allSubjects')}</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          {chapters.length > 0 && (
            <select aria-label={t('chapterName')} value={chapterId} onChange={(e) => filter({ chapter: Number(e.target.value) })}>
              <option value={0}>{t('allChapters')}</option>
              {chapters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          )}
          {topics.length > 0 && (
            <select aria-label={t('navBankTopics')} value={tagId} onChange={(e) => filter({ tag: Number(e.target.value) })}>
              <option value={0}>{t('allTags')}</option>
              {topics.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          )}
          <button type="button" className="btn ghost" onClick={() => find()}>{t('search')}</button>
        </div>
        {found && (found.length === 0 ? <p className="muted small">{t('noConcepts')}</p> : (
          <ul className="series-found">
            {found.map((c) => (
              <li key={c.id}>
                <span>{c.title}</span>
                <button type="button" className="btn small" disabled={inList.has(c.id)}
                  onClick={() => setItems([...items, { id: c.id, title: c.title }])}>
                  {inList.has(c.id) ? '✓' : `+ ${t('add')}`}
                </button>
              </li>
            ))}
          </ul>
        ))}
      </div>
      {message && <div className="notice error">{message}</div>}
      <div className="form-footer">
        <span />
        <div className="actions">
          <button type="submit" className="btn primary" disabled={saving || !title.trim() || !classId}>
            {saving ? t('saving') : t('save')}
          </button>
        </div>
      </div>
    </form>
  );
}
