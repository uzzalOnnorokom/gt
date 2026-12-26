import { useEffect, useState, type FormEvent } from 'react';
import type { Catalog, ClassNode, QuestionSetMode, QuestionType } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { Picker } from '../components';
import { useI18n } from '../i18n';
import { navigate } from '../router';

const NEGATIVE_OPTIONS = [0, 0.25, 0.5];
const ATTEMPT_OPTIONS = [null, 1, 3, 5];
const CLASS_KEY = 'examClass';
// Written exams: how many questions to start with, and the time when a limit is chosen.
const WRITTEN_COUNT = 10;
const WRITTEN_MINUTES = 60;

/** A count of one type from a node that has the total and the MCQs. */
const countOf = (type: QuestionType, node: { questionCount: number; mcqCount: number }) =>
  type === 'mcq' ? node.mcqCount : node.questionCount - node.mcqCount;

/** The class picked last time, if it still exists, else the first class. */
function startingClass(classes: ClassNode[]) {
  let saved = 0;
  try {
    saved = Number(localStorage.getItem(CLASS_KEY));
  } catch {
    // Storage can be unavailable; fall back to the first class.
  }
  return classes.find((k) => k.id === saved)?.id ?? classes[0]?.id ?? null;
}

export function NewExamPage() {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(async () => {
    const classes = await api.bank.classes();
    const classId = startingClass(classes);
    return { classes, classId, catalog: classId ? await api.catalog(classId) : null };
  });
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  if (!data.classId || !data.catalog) return <div className="empty"><p>{t('noClasses')}</p></div>;
  return <NewExamForm classes={data.classes} startClassId={data.classId} startCatalog={data.catalog} />;
}

function NewExamForm({ classes, startClassId, startCatalog }: {
  classes: ClassNode[];
  startClassId: number;
  startCatalog: Catalog;
}) {
  const { t, num } = useI18n();
  const defaultPreset = startCatalog.presets.find((p) => p.isDefault) ?? startCatalog.presets[0];

  const [questionType, setQuestionType] = useState<QuestionType>('mcq');
  const [classId, setClassId] = useState(startClassId);
  const [subjectIds, setSubjectIds] = useState<number[]>([]);
  const [chapterIds, setChapterIds] = useState<number[]>([]);
  // Topic and source counts are per class; the previous class's list shows until the new one loads.
  const { data: classCatalog } = useLoad(
    () => (classId === startClassId ? Promise.resolve(startCatalog) : api.catalog(classId)),
    [classId],
  );
  const catalog = classCatalog ?? startCatalog;
  const klass = classes.find((k) => k.id === classId)!;
  // Chapters of the chosen subjects, or of every subject in the class when none is chosen.
  const chapterSubjects = subjectIds.length ? klass.subjects.filter((s) => subjectIds.includes(s.id)) : klass.subjects;
  const chapterItems = chapterSubjects.flatMap((s) => s.chapters.map((h) => ({
    id: h.id,
    label: chapterSubjects.length > 1 ? `${s.name} › ${h.name}` : h.name,
    count: countOf(questionType, h),
  })));

  const chooseClass = (id: number) => {
    setClassId(id);
    setSubjectIds([]);
    setChapterIds([]);
    setTopicIds([]);
    setSourceIds([]);
    try {
      localStorage.setItem(CLASS_KEY, String(id));
    } catch {
      // The choice still applies to this exam.
    }
  };
  const chooseSubjects = (ids: number[]) => {
    setSubjectIds(ids);
    const kept = new Set((ids.length ? klass.subjects.filter((s) => ids.includes(s.id)) : klass.subjects)
      .flatMap((s) => s.chapters.map((h) => h.id)));
    setChapterIds(chapterIds.filter((id) => kept.has(id)));
  };

  const [title, setTitle] = useState('');
  const [presetSlug, setPresetSlug] = useState<string>(defaultPreset?.slug ?? 'custom');
  const [questionCount, setQuestionCount] = useState(defaultPreset?.questionCount ?? 25);
  const [durationMinutes, setDurationMinutes] = useState((defaultPreset?.durationSeconds ?? 1200) / 60);
  const [negativeMarks, setNegativeMarks] = useState(0);
  const [timed, setTimed] = useState(true);
  const [questionSetMode, setQuestionSetMode] = useState<QuestionSetMode>('fixed');
  const [maxAttempts, setMaxAttempts] = useState<number | null>(null);
  const [topicIds, setTopicIds] = useState<number[]>([]);
  const [sourceIds, setSourceIds] = useState<number[]>([]);
  const [available, setAvailable] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api.candidateCount({ questionType, classId, subjectIds, chapterIds, topicIds, sourceIds }).then(
        ({ count }) => live && setAvailable(count),
        () => live && setAvailable(null),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [questionType, classId, subjectIds, chapterIds, topicIds, sourceIds]);

  const choosePreset = (slug: string) => {
    setPresetSlug(slug);
    const preset = catalog.presets.find((p) => p.slug === slug);
    if (preset) {
      setQuestionCount(preset.questionCount);
      setDurationMinutes(preset.durationSeconds / 60);
    }
  };

  // Written exams have no presets: a count, and a time limit only if wanted.
  const chooseType = (type: QuestionType) => {
    setQuestionType(type);
    if (type === 'written') {
      setPresetSlug('custom');
      setQuestionCount(WRITTEN_COUNT);
      setDurationMinutes(WRITTEN_MINUTES);
      setTimed(false);
    } else {
      choosePreset(defaultPreset?.slug ?? 'custom');
      setTimed(true);
    }
  };
  const written = questionType === 'written';
  const kind = t(written ? 'kindWritten' : 'kindMcq');

  const tooFew = available !== null && available < questionCount;
  const validNumbers = Number.isInteger(questionCount) && questionCount >= 1 && questionCount <= 200
    && (!timed || (Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 240));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await api.createExam({
        title: title.trim() || t(written ? 'defaultWrittenTitle' : 'defaultTitle'),
        questionType,
        timed,
        questionCount,
        durationMinutes,
        negativeMarks,
        questionSetMode,
        maxAttempts,
        classId,
        subjectIds,
        chapterIds,
        topicIds,
        sourceIds,
      });
      navigate('/');
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'not_enough_questions'
        ? t('notEnough', { n: Number(e.body.available), kind })
        : t('genericError'));
      setSaving(false);
    }
  };

  return (
    <form className="new-exam" onSubmit={submit}>
      <div className="page-head">
        <h1>{t('newExam')}</h1>
      </div>

      <div className="card form-card">
        <fieldset className="field">
          <legend>{t('examType')}</legend>
          <div className="segmented exam-type">
            {(['mcq', 'written'] as const).map((type) => (
              <button key={type} type="button" className={questionType === type ? 'on' : ''} onClick={() => chooseType(type)}>
                <strong>{t(type === 'mcq' ? 'typeMcq' : 'typeWritten')}</strong>
                <small>{t(type === 'mcq' ? 'examTypeMcqHint' : 'examTypeWrittenHint')}</small>
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="field">
          <legend>{t('className')} <span className="badge wrong">{t('reqRequired')}</span></legend>
          <div className="segmented wrap">
            {classes.map((k) => (
              <button key={k.id} type="button" className={classId === k.id ? 'on' : ''} onClick={() => chooseClass(k.id)}>
                <strong>{k.name}</strong>
                <small>{written ? t('writtenN', { n: num(countOf('written', k)) }) : `MCQ ${num(k.mcqCount)}`}</small>
              </button>
            ))}
          </div>
        </fieldset>
        {klass.subjects.length > 0 && (
          <div className="pickers">
            <Picker
              label={`${t('subjectName')} (${t('reqOptional')})`}
              searchLabel={t('search')}
              items={klass.subjects.map((s) => ({ id: s.id, label: s.name, count: countOf(questionType, s) }))}
              selected={subjectIds}
              onChange={chooseSubjects}
            />
            {chapterItems.length > 0 && (
              <Picker
                label={`${t('chapterName')} (${t('reqOptional')})`}
                searchLabel={t('search')}
                items={chapterItems}
                selected={chapterIds}
                onChange={setChapterIds}
              />
            )}
          </div>
        )}
      </div>

      <div className="card form-card">
        <label className="field">
          <span>{t('examTitle')}</span>
          <input
            type="text"
            value={title}
            maxLength={120}
            placeholder={t(written ? 'defaultWrittenTitle' : 'defaultTitle')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        {written ? (
          <fieldset className="field">
            <legend>{t('timeAndCount')}</legend>
            <div className="row">
              <label className="field compact">
                <span>{t('questionCount')}</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Math.trunc(Number(e.target.value)))}
                />
              </label>
              <div className="field compact">
                <span>{t('timeLimit')}</span>
                <div className="segmented">
                  <button type="button" className={timed ? '' : 'on'} onClick={() => setTimed(false)}>{t('noTimeLimit')}</button>
                  <button type="button" className={timed ? 'on' : ''} onClick={() => setTimed(true)}>{t('withTimeLimit')}</button>
                </div>
              </div>
              {timed && (
                <label className="field compact">
                  <span>{t('durationMinutes')}</span>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Math.trunc(Number(e.target.value)))}
                  />
                </label>
              )}
            </div>
            {!timed && <small className="muted">{t('noTimeLimitHint')}</small>}
          </fieldset>
        ) : (
        <fieldset className="field">
          <legend>{t('timeAndCount')}</legend>
          <div className="segmented wrap">
            {catalog.presets.map((p) => (
              <button
                key={p.slug}
                type="button"
                className={presetSlug === p.slug ? 'on' : ''}
                onClick={() => choosePreset(p.slug)}
              >
                <strong>{t('questionsN', { n: p.questionCount })}</strong>
                <small>{t('minutesN', { n: p.durationSeconds / 60 })}</small>
              </button>
            ))}
            <button type="button" className={presetSlug === 'custom' ? 'on' : ''} onClick={() => setPresetSlug('custom')}>
              <strong>{t('custom')}</strong>
              <small>…</small>
            </button>
          </div>
          {presetSlug === 'custom' && (
            <div className="row">
              <label className="field compact">
                <span>{t('questionCount')}</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Math.trunc(Number(e.target.value)))}
                />
              </label>
              <label className="field compact">
                <span>{t('durationMinutes')}</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Math.trunc(Number(e.target.value)))}
                />
              </label>
            </div>
          )}
        </fieldset>
        )}

        <div className="row">
          {!written && (
          <fieldset className="field">
            <legend>{t('marking')}</legend>
            <div className="segmented">
              {NEGATIVE_OPTIONS.map((n) => (
                <button key={n} type="button" className={negativeMarks === n ? 'on' : ''} onClick={() => setNegativeMarks(n)}>
                  {n === 0 ? t('negNone') : `−${num(n)}`}
                </button>
              ))}
            </div>
            <small className="muted">{t('markingHint')}</small>
          </fieldset>
          )}

          <fieldset className="field">
            <legend>{t('maxAttempts')}</legend>
            <div className="segmented">
              {ATTEMPT_OPTIONS.map((n) => (
                <button key={String(n)} type="button" className={maxAttempts === n ? 'on' : ''} onClick={() => setMaxAttempts(n)}>
                  {n === null ? t('unlimited') : num(n)}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <fieldset className="field">
          <legend>{t('questionSet')}</legend>
          <div className="segmented">
            {(['fixed', 'per_attempt'] as const).map((mode) => (
              <button key={mode} type="button" className={questionSetMode === mode ? 'on' : ''} onClick={() => setQuestionSetMode(mode)}>
                {t(mode === 'fixed' ? 'modeFixed' : 'modePerAttempt')}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="card form-card">
        <h2>{t('filters')}</h2>
        <p className="muted small">{t('filtersHint', { kind })}</p>
        <div className="pickers">
          <Picker
            label={t('topics')}
            searchLabel={t('searchTopics')}
            items={catalog.topics.map((x) => ({ id: x.id, label: x.name, count: written ? x.writtenCount : x.mcqCount }))}
            selected={topicIds}
            onChange={setTopicIds}
          />
          <Picker
            label={t('sources')}
            searchLabel={t('searchSources')}
            items={catalog.sources.map((x) => ({
              id: x.id,
              label: `${x.organization} ${x.year} — ${x.title}`,
              count: written ? x.writtenCount : x.mcqCount,
            }))}
            selected={sourceIds}
            onChange={setSourceIds}
          />
        </div>
      </div>

      <div className="form-footer">
        <span className={tooFew ? 'availability bad' : 'availability'}>
          {available === null ? '…' : tooFew ? t('notEnough', { n: available, kind }) : t('availableN', { n: available, kind })}
        </span>
        <div className="actions">
          <a className="btn ghost" href="#/">{t('cancel')}</a>
          <button type="submit" className="btn primary" disabled={saving || tooFew || !validNumbers}>
            {saving ? t('creating') : t('create')}
          </button>
        </div>
      </div>
      {message && <div className="notice error">{message}</div>}
    </form>
  );
}
