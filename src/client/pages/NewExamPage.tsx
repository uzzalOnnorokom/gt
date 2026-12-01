import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Catalog, QuestionSetMode } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useI18n } from '../i18n';
import { navigate } from '../router';

const NEGATIVE_OPTIONS = [0, 0.25, 0.5];
const ATTEMPT_OPTIONS = [null, 1, 3, 5];

export function NewExamPage() {
  const { data: catalog, error, reload } = useLoad(api.catalog);
  if (error) return <LoadError onRetry={reload} />;
  if (!catalog) return <Loading />;
  return <NewExamForm catalog={catalog} />;
}

function NewExamForm({ catalog }: { catalog: Catalog }) {
  const { t, num } = useI18n();
  const defaultPreset = catalog.presets.find((p) => p.isDefault) ?? catalog.presets[0];

  const [title, setTitle] = useState('');
  const [presetSlug, setPresetSlug] = useState<string>(defaultPreset?.slug ?? 'custom');
  const [questionCount, setQuestionCount] = useState(defaultPreset?.questionCount ?? 25);
  const [durationMinutes, setDurationMinutes] = useState((defaultPreset?.durationSeconds ?? 1200) / 60);
  const [negativeMarks, setNegativeMarks] = useState(0);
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
      api.candidateCount(topicIds, sourceIds).then(
        ({ count }) => live && setAvailable(count),
        () => live && setAvailable(null),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [topicIds, sourceIds]);

  const choosePreset = (slug: string) => {
    setPresetSlug(slug);
    const preset = catalog.presets.find((p) => p.slug === slug);
    if (preset) {
      setQuestionCount(preset.questionCount);
      setDurationMinutes(preset.durationSeconds / 60);
    }
  };

  const tooFew = available !== null && available < questionCount;
  const validNumbers = Number.isInteger(questionCount) && questionCount >= 1 && questionCount <= 200
    && Number.isInteger(durationMinutes) && durationMinutes >= 1 && durationMinutes <= 240;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await api.createExam({
        title: title.trim() || t('defaultTitle'),
        questionCount,
        durationMinutes,
        negativeMarks,
        questionSetMode,
        maxAttempts,
        topicIds,
        sourceIds,
      });
      navigate('/');
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'not_enough_questions'
        ? t('notEnough', { n: Number(e.body.available) })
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
        <label className="field">
          <span>{t('examTitle')}</span>
          <input
            type="text"
            value={title}
            maxLength={120}
            placeholder={t('defaultTitle')}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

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

        <div className="row">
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
        <p className="muted small">{t('filtersHint')}</p>
        <div className="pickers">
          <Picker
            label={t('topics')}
            searchLabel={t('searchTopics')}
            items={catalog.topics.map((x) => ({ id: x.id, label: x.name, count: x.mcqCount }))}
            selected={topicIds}
            onChange={setTopicIds}
          />
          <Picker
            label={t('sources')}
            searchLabel={t('searchSources')}
            items={catalog.sources.map((x) => ({
              id: x.id,
              label: `${x.organization} ${x.year} — ${x.title}`,
              count: x.mcqCount,
            }))}
            selected={sourceIds}
            onChange={setSourceIds}
          />
        </div>
      </div>

      <div className="form-footer">
        <span className={tooFew ? 'availability bad' : 'availability'}>
          {available === null ? '…' : tooFew ? t('notEnough', { n: available }) : t('availableN', { n: available })}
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

type PickerItem = { id: number; label: string; count: number };

function Picker({ label, searchLabel, items, selected, onChange }: {
  label: string;
  searchLabel: string;
  items: PickerItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  const { t, num } = useI18n();
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((x) => x.label.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="picker">
      <div className="picker-head">
        <strong>{label}</strong>
        {selected.length > 0 && (
          <span className="muted small">
            {t('selectedN', { n: selected.length })}
            {' · '}
            <button type="button" className="link" onClick={() => onChange([])}>{t('clearSelection')}</button>
          </span>
        )}
      </div>
      <input type="search" placeholder={searchLabel} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="picker-list">
        {visible.map((item) => (
          <li key={item.id}>
            <label className={selected.includes(item.id) ? 'on' : ''}>
              <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
              <span className="picker-label">{item.label}</span>
              <span className="count">{num(item.count)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
