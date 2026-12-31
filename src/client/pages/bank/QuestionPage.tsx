import { useState, type FormEvent } from 'react';
import { api } from '../../api';
import { LoadError, Loading, OPTION_LABELS, useLoad } from '../../common';
import { Modal, MultiSelect } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { InlineText, QuestionText } from '../../questionText';
import { href } from '../../router';
import { QuestionConcepts } from '../ConceptsPage';
import { SourceForm, sourceName } from './SourcesPage';
import { slugify } from './TopicsPage';

/** Adds and removes a question's topic tags; each change saves at once. */
function TagEditor({ questionId, topics, onSaved }: {
  questionId: number;
  topics: { id: number; name: string }[];
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const { data: allTopics, reload: reloadTopics } = useLoad(api.bank.topics);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const ids = topics.map((x) => x.id);

  const save = async (next: number[]) => {
    setSaving(true);
    setFailed(false);
    try {
      await api.bank.setQuestionTopics(questionId, next);
      onSaved();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  // A Bangla name has no Latin letters for a slug, so it gets a generated one.
  const createTopic = async (name: string) => {
    const { id } = await api.bank.createTopic({ name, slug: slugify(name) || `topic-${Date.now().toString(36)}` });
    reloadTopics();
    return id;
  };

  return (
    <div className="tag-editor">
      <div className="chips">
        {topics.map((topic) => (
          <span key={topic.id} className="chip tag">
            <a href={href('/bank/questions', { topic: topic.id })}>{topic.name}</a>
            <button type="button" aria-label={`${t('remove')} ${topic.name}`} disabled={saving}
              onClick={() => save(ids.filter((x) => x !== topic.id))}>✕</button>
          </span>
        ))}
        <MultiSelect
          label={t('navBankTopics')}
          allLabel={t('addTag')}
          buttonLabel={`+ ${t('addTag')}`}
          searchLabel={t('searchTopics')}
          items={(allTopics ?? []).map((x) => ({ id: x.id, label: x.name, count: x.questionCount }))}
          selected={ids}
          onChange={save}
          onCreate={createTopic}
        />
      </div>
      {failed && <p className="availability bad small">{t('genericError')}</p>}
    </div>
  );
}

/** Links the question to a source exam, or to a new one made here; saving a source it has already changes its locator. */
function AddSourceModal({ questionId, onClose, onSaved }: { questionId: number; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const { data: sources, reload } = useLoad(api.bank.sources);
  const [sourceId, setSourceId] = useState(0);
  // The list can be narrowed to one year's exams (0: every year).
  const [year, setYear] = useState(0);
  const [sourceUrl, setSourceUrl] = useState('');
  const [locator, setLocator] = useState('');
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const choose = (id: number, url?: string) => {
    setSourceId(id);
    setSourceUrl(url ?? sources?.find((s) => s.id === id)?.sourceUrl ?? '');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFailed(false);
    try {
      await api.bank.linkQuestionSource(questionId, sourceId, { sourceUrl: sourceUrl.trim(), locator: locator.trim() });
      onSaved();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  if (creating) {
    return <SourceForm source={null} onClose={() => setCreating(false)}
      onSaved={(id, input) => { setCreating(false); reload(); choose(id, input.sourceUrl); }} />;
  }
  return (
    <Modal title={t('linkSourceTitle')} onClose={onClose}>
      {!sources ? <Loading /> : (
        <form className="modal-form" onSubmit={submit}>
          <label className="field">
            <span>{t('year')}</span>
            <select value={year || ''} onChange={(e) => {
              const next = Number(e.target.value);
              setYear(next);
              // A chosen exam of another year is let go.
              if (next && sources.find((s) => s.id === sourceId)?.year !== next) choose(0);
            }}>
              <option value="">{t('allYears')}</option>
              {[...new Set(sources.map((s) => s.year))].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('chooseSource')}</span>
            <select required value={sourceId || ''} autoFocus onChange={(e) => choose(Number(e.target.value))}>
              <option value="">{t('chooseSource')}</option>
              {sources.filter((s) => !year || s.year === year).map((s) => <option key={s.id} value={s.id}>{sourceName(s)}</option>)}
            </select>
          </label>
          <button type="button" className="link" onClick={() => setCreating(true)}>+ {t('newSource')}</button>
          <label className="field">
            <span>{t('locator')}</span>
            <input type="text" required maxLength={200} placeholder={t('locatorHint')} value={locator} onChange={(e) => setLocator(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('sourceLink')}</span>
            <input type="url" pattern="https?://.+" value={sourceUrl} placeholder={t('optional')} onChange={(e) => setSourceUrl(e.target.value)} />
          </label>
          {failed && <div className="notice error">{t('invalidForm')}</div>}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
            <button type="submit" className="btn primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function QuestionPage({ questionId, canEdit }: { questionId: number; canEdit: boolean }) {
  const { t, lang } = useI18n();
  const ask = useConfirm();
  const { data: q, error, reload } = useLoad(() => api.bank.question(questionId), [questionId]);
  const [busy, setBusy] = useState(false);
  const [addingSource, setAddingSource] = useState(false);

  if (error) return <LoadError onRetry={reload} />;
  if (!q) return <Loading />;

  const toggleArchive = async () => {
    if (!q.archivedAt && !await ask({ message: t('archiveQuestionConfirm'), tone: 'danger', confirmLabel: t('archiveQuestion') })) {
      return;
    }
    setBusy(true);
    try {
      if (q.archivedAt) await api.bank.restoreQuestion(q.id);
      else await api.bank.archiveQuestion(q.id);
      reload();
    } catch {
      await ask({ message: t('genericError'), tone: 'notice' });
    } finally {
      setBusy(false);
    }
  };

  const unlinkSource = async (s: { examOriginId: number; organization: string; year: number; title: string }) => {
    if (!await ask({ message: t('unlinkSourceConfirm', { name: sourceName(s) }), tone: 'danger', confirmLabel: t('remove') })) return;
    try {
      await api.bank.unlinkQuestionSource(q.id, s.examOriginId);
      reload();
    } catch {
      await ask({ message: t('genericError'), tone: 'notice' });
    }
  };

  return (
    <section className="question-detail">
      <a className="back-link" href="#/bank/questions">← {t('backToList')}</a>
      <div className="page-head">
        <div className="title-line">
          <h1>{t('questionNo', { n: q.id })}</h1>
          <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
          {q.archivedAt && <span className="badge expired">{t('statusArchived')}</span>}
          <nav className="breadcrumb small" aria-label={t('className')}>
            <a href={href('/bank/questions', { class: q.classId })}>{q.className}</a>
            {q.subjectId && <> › <a href={href('/bank/questions', { class: q.classId, subject: q.subjectId })}>{q.subjectName}</a></>}
            {q.chapterId && <> › <a href={href('/bank/questions', { class: q.classId, subject: q.subjectId, chapter: q.chapterId })}>{q.chapterName}</a></>}
          </nav>
        </div>
        {canEdit && (
          <div className="actions">
            <a className="btn ghost" href={href('/bank/questions/print', { search: `#${q.id}` })}>🖨 {t('makePdf')}</a>
            <a className="btn ghost" href={`#/bank/questions/${q.id}/edit`}>{t('edit')}</a>
            <button type="button" className={q.archivedAt ? 'btn ghost' : 'btn ghost danger'} disabled={busy} onClick={toggleArchive}>
              {q.archivedAt ? t('restore') : t('archiveQuestion')}
            </button>
          </div>
        )}
      </div>

      <article className="card detail-card">
        <QuestionText className="prompt" text={q.prompt} />
        {q.options ? (
          <ul className="options static">
            {q.options.map((option, i) => (
              <li key={option} className={option === q.answer ? 'option right' : 'option'}>
                <span className="option-label">{OPTION_LABELS[lang][i] ?? i + 1}</span>
                <span className="option-text"><InlineText text={option} /></span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="answer-block">
            <strong>{t('answer')}</strong>
            <QuestionText text={q.answer} />
          </div>
        )}
        {q.explanation && (
          <div className="explanation">
            <strong>{t('explanation')}</strong>
            <QuestionText text={q.explanation} />
          </div>
        )}
      </article>

      <div className="detail-grid">
        <div className="card detail-card">
          <h2>{t('answerOrigin')}</h2>
          <p>
            {t(q.answerOrigin === 'published' ? 'originPublished' : 'originWorked')}
            {q.answerSourceUrl && (
              <> · <a href={q.answerSourceUrl} target="_blank" rel="noreferrer">{t('seeSource')} ↗</a></>
            )}
          </p>
          <h2 className="spaced">{t('subjectTopics')}</h2>
          {q.subjectTopics.length ? (
            <div className="chips">
              {q.subjectTopics.map((x) => (
                <a key={x.id} className="chip link-chip"
                  href={href('/bank/questions', { class: q.classId, subject: q.subjectId, stopic: x.id })}>{x.name}</a>
              ))}
            </div>
          ) : <p className="muted">—</p>}
          <h2 className="spaced">{t('navBankTopics')}</h2>
          {canEdit ? <TagEditor questionId={q.id} topics={q.topics} onSaved={reload} /> : q.topics.length ? (
            <div className="chips">
              {q.topics.map((topic) => (
                <a key={topic.id} className="chip link-chip" href={href('/bank/questions', { topic: topic.id })}>{topic.name}</a>
              ))}
            </div>
          ) : <p className="muted">—</p>}
        </div>

        <div className="card detail-card">
          <h2>{t('navConcepts')}</h2>
          <QuestionConcepts questionId={q.id} classId={q.classId} concepts={q.concepts} canEdit={canEdit} onSaved={reload} />
          <h2 className="spaced">{t('appearsIn')}</h2>
          {q.sourceDetails.length === 0 ? <p className="muted">{t('noSources')}</p> : (
            <ul className="source-list">
              {q.sourceDetails.map((s) => (
                <li key={s.examOriginId}>
                  <a href={href('/bank/questions', { source: s.examOriginId })}>{s.organization} {s.year} — {s.title}</a>
                  <span className="muted small">
                    {t('locator')}: {s.locator}{s.sourceUrl && <> · <a href={s.sourceUrl} target="_blank" rel="noreferrer">{t('seeSource')} ↗</a></>}
                    {canEdit && (
                      <> · <button type="button" className="link danger" aria-label={`${t('remove')} ${sourceName(s)}`}
                        onClick={() => unlinkSource(s)}>{t('remove')}</button></>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canEdit && <button type="button" className="btn ghost small" onClick={() => setAddingSource(true)}>{t('addSource')}</button>}
          {addingSource && (
            <AddSourceModal questionId={q.id} onClose={() => setAddingSource(false)}
              onSaved={() => { setAddingSource(false); reload(); }} />
          )}
          {q.otherSources.length > 0 && (
            <>
              <h2 className="spaced">{t('otherSources')}</h2>
              <ul className="source-list">
                {q.otherSources.map((s) => (
                  <li key={`${s.sourceUrl}|${s.locator}`}>
                    {s.sourceUrl ? <a href={s.sourceUrl} target="_blank" rel="noreferrer">{s.examTitle ?? t('unknownSource')} ↗</a> : <span>{s.examTitle ?? t('unknownSource')}</span>}
                    <span className="muted small">{t('locator')}: {s.locator}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
