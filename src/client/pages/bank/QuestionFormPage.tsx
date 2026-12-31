import { useState, type FormEvent } from 'react';
import { FormatArea } from '../../formatBar';
import { ImageTextArea } from '../../imageField';
import type {
  AnswerOrigin,
  BankSource,
  BankTopic,
  ClassNode,
  QuestionInput,
  QuestionOccurrence,
  QuestionType,
} from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, OPTION_LABELS, useLoad } from '../../common';
import { Picker, PlacementSelect, type Placement } from '../../components';
import { useI18n } from '../../i18n';
import { findMarkup } from '../../markup';
import { InlineText, QuestionText } from '../../questionText';
import { navigate } from '../../router';
import { SourceForm, sourceName } from './SourcesPage';

/** A non-blocking note that some text looks like LaTeX or Markdown, which the site shows as typed. */
export function MarkupWarning({ snippets }: { snippets: string[] }) {
  const { t } = useI18n();
  return (
    <div className="notice warn small">
      {t('markupWarning')} <span className="mono">{snippets.slice(0, 3).join('  ·  ')}</span>
    </div>
  );
}

const MAX_OPTIONS = 8;

/** Create a question, or edit one when questionId is given. Admins only. sourceId starts a new one in that source exam. */
export function QuestionFormPage({ questionId, sourceId }: { questionId?: number; sourceId?: number }) {
  const { t } = useI18n();
  const { data, error, reload } = useLoad(
    () => Promise.all([
      api.bank.classes(),
      api.bank.topics(),
      api.bank.sources(),
      questionId === undefined ? Promise.resolve(null) : api.bank.question(questionId),
    ]),
    [questionId],
  );
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, topics, sources, question] = data;
  const back = question ? `#/bank/questions/${question.id}` : sourceId ? '#/bank/sources' : '#/bank/questions';
  const preset = sources.find((s) => s.id === sourceId);

  return (
    <section className="question-form-page">
      <a className="back-link" href={back}>← {t('backToList')}</a>
      <div className="page-head">
        <h1>{question ? t('editQuestion') : t('newQuestion')}</h1>
      </div>
      <QuestionForm
        classes={classes}
        topics={topics}
        sources={sources}
        initial={question}
        presetSource={question ? undefined : preset}
        locked={question?.inUse ?? false}
        cancelHref={back}
        onSave={async (input) => {
          if (question) {
            await api.bank.updateQuestion(question.id, input);
            navigate(`/bank/questions/${question.id}`);
          } else {
            const { id } = await api.bank.createQuestion(input);
            navigate(`/bank/questions/${id}`);
          }
        }}
      />
    </section>
  );
}

type Occurrence = QuestionOccurrence & { key: number };

/**
 * The question editor. onSave may throw an ApiError; its code becomes the message shown.
 * locked keeps the type and options fixed, for a question that has appeared in exams.
 */
export function QuestionForm({ classes, topics, sources: givenSources, initial, presetSource, locked = false, onSave, cancelHref, onCancel }: {
  classes: ClassNode[];
  topics: BankTopic[];
  sources: BankSource[];
  initial: QuestionInput | null;
  /** A source exam a new question starts in. */
  presetSource?: BankSource;
  locked?: boolean;
  onSave: (input: QuestionInput) => Promise<void>;
  cancelHref?: string;
  onCancel?: () => void;
}) {
  const { t, lang } = useI18n();

  const [placement, setPlacement] = useState<Placement>({
    classId: initial?.classId ?? classes[0]?.id ?? null,
    subjectId: initial?.subjectId ?? null,
    chapterId: initial?.chapterId ?? null,
  });
  const [type, setType] = useState<QuestionType>(initial?.type ?? 'mcq');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [options, setOptions] = useState<string[]>(initial?.options?.length ? initial.options : ['', '', '', '']);
  const [answerIndex, setAnswerIndex] = useState(initial?.options ? initial.options.indexOf(initial.answer) : -1);
  const [writtenAnswer, setWrittenAnswer] = useState(initial?.type === 'written' ? initial.answer : '');
  const [explanation, setExplanation] = useState(initial?.explanation ?? '');
  const [answerOrigin, setAnswerOrigin] = useState<AnswerOrigin>(initial?.answerOrigin ?? 'worked');
  const [answerSourceUrl, setAnswerSourceUrl] = useState(initial?.answerSourceUrl ?? '');
  const [topicIds, setTopicIds] = useState<number[]>(initial?.topicIds ?? []);
  const [subjectTopicIds, setSubjectTopicIds] = useState<number[]>(initial?.subjectTopicIds ?? []);
  // Only the chosen subject's topics can be picked; ones left from another subject are dropped on save.
  const subjectTopics = classes.flatMap((k) => k.subjects).find((s) => s.id === placement.subjectId)?.topics ?? [];
  const [occurrences, setOccurrences] = useState<Occurrence[]>(
    initial ? initial.sources.map((s, key) => ({ ...s, key }))
      : presetSource ? [{ key: 0, examOriginId: presetSource.id, sourceUrl: presetSource.sourceUrl, locator: '' }] : [],
  );
  // Sources made from this form are added to the list without reloading the page.
  const [sources, setSources] = useState(givenSources);
  const [creatingSource, setCreatingSource] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; existingId?: number } | null>(null);

  // Formulas left as LaTeX or Markdown show as raw symbols; warn, but still allow saving.
  const markup = findMarkup([prompt, explanation, ...(type === 'mcq' ? options : [writtenAnswer])]);
  // Shows the question as the site will, as it is typed.
  const [previewing, setPreviewing] = useState(false);
  const setOption = (i: number, value: string) => setOptions(options.map((o, j) => (j === i ? value : o)));
  const removeOption = (i: number) => {
    setOptions(options.filter((_, j) => j !== i));
    if (answerIndex === i) setAnswerIndex(-1);
    else if (answerIndex > i) setAnswerIndex(answerIndex - 1);
  };
  const updateOccurrence = (key: number, change: Partial<QuestionOccurrence>) =>
    setOccurrences(occurrences.map((o) => (o.key === key ? { ...o, ...change } : o)));
  const usedSources = new Set(occurrences.map((o) => o.examOriginId));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (type === 'mcq' && answerIndex < 0) {
      setMessage({ text: t('pickCorrectOption') });
      return;
    }
    if (answerOrigin === 'published' && !answerSourceUrl.trim()) {
      setMessage({ text: t('answerSourceRequired') });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await onSave({
        classId: placement.classId!,
        subjectId: placement.subjectId,
        chapterId: placement.chapterId,
        type,
        prompt,
        options: type === 'mcq' ? options.map((o) => o.trim()) : null,
        answer: type === 'mcq' ? options[answerIndex].trim() : writtenAnswer,
        explanation,
        answerOrigin,
        answerSourceUrl: answerSourceUrl.trim() || null,
        topicIds,
        subjectTopicIds: subjectTopicIds.filter((id) => subjectTopics.some((x) => x.id === id)),
        sources: occurrences.filter((o) => o.examOriginId > 0)
          .map(({ examOriginId, sourceUrl, locator }) => ({ examOriginId, sourceUrl, locator })),
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'duplicate' && typeof e.body.id === 'number') {
        setMessage({ text: t('duplicateQuestion'), existingId: e.body.id });
      } else if (e instanceof ApiError && e.code === 'invalid_placement') {
        setMessage({ text: t('invalidPlacement') });
      } else if (e instanceof ApiError && e.code === 'question_in_use') {
        setMessage({ text: t('questionInUse') });
      } else {
        setMessage({ text: t('invalidForm') });
      }
    }
    setSaving(false);
  };

  return (
    <>
    <form className="question-form" onSubmit={submit}>
      {locked && <div className="notice info">{t('inUseNote')}</div>}

      <div className="card form-card">
        <PlacementSelect classes={classes} value={placement} onChange={setPlacement} />

        <fieldset className="field">
          <legend>{t('questionType')}</legend>
          <div className="segmented">
            {(['mcq', 'written'] as const).map((value) => (
              <button key={value} type="button" disabled={locked} className={type === value ? 'on' : ''} onClick={() => setType(value)}>
                {t(value === 'mcq' ? 'typeMcq' : 'typeWritten')}
              </button>
            ))}
          </div>
        </fieldset>

        <FormatArea>
        <div className="field">
          <span>{t('promptLabel')}</span>
          {/* A written question and its answer run longer than an MCQ's, so their boxes start taller. */}
          <ImageTextArea aria-label={t('promptLabel')} required rows={type === 'written' ? 6 : 4} maxLength={5000} value={prompt} onChange={setPrompt} />
        </div>

        {type === 'mcq' ? (
          <fieldset className="field">
            <legend>{t('optionsLabel')}</legend>
            <div className="option-editor">
              {options.map((option, i) => (
                <div key={i} className={answerIndex === i ? 'option-edit correct' : 'option-edit'}>
                  <input
                    type="radio"
                    name="answer"
                    aria-label={`${t('answer')} ${OPTION_LABELS[lang][i]}`}
                    checked={answerIndex === i}
                    onChange={() => setAnswerIndex(i)}
                  />
                  <span className="option-label">{OPTION_LABELS[lang][i]}</span>
                  <input type="text" required maxLength={1000} value={option} readOnly={locked}
                    onChange={(e) => setOption(i, e.target.value)} />
                  {!locked && options.length > 2 && (
                    <button type="button" className="btn ghost small" onClick={() => removeOption(i)}>{t('remove')}</button>
                  )}
                </div>
              ))}
            </div>
            {!locked && options.length < MAX_OPTIONS && (
              <button type="button" className="link" onClick={() => setOptions([...options, ''])}>{t('addOption')}</button>
            )}
          </fieldset>
        ) : (
          <div className="field">
            <span>{t('answer')}</span>
            <ImageTextArea aria-label={t('answer')} required rows={12} maxLength={5000} value={writtenAnswer} onChange={setWrittenAnswer} />
          </div>
        )}

        <div className="field">
          <span>{t('explanation')}{type === 'written' && <small className="muted"> ({t('optional')})</small>}</span>
          <ImageTextArea aria-label={t('explanation')} required={type === 'mcq'} rows={4} maxLength={5000} value={explanation} onChange={setExplanation} />
        </div>
        {markup.length > 0 && <MarkupWarning snippets={markup} />}
        </FormatArea>

        <div className="row">
          <fieldset className="field">
            <legend>{t('answerOrigin')}</legend>
            <div className="segmented">
              {(['worked', 'published'] as const).map((value) => (
                <button key={value} type="button" className={answerOrigin === value ? 'on' : ''} onClick={() => setAnswerOrigin(value)}>
                  {t(value === 'worked' ? 'originWorked' : 'originPublished')}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="field">
            <span>{t('answerSourceUrl')}</span>
            <input type="url" pattern="https?://.+" required={answerOrigin === 'published'} value={answerSourceUrl}
              onChange={(e) => setAnswerSourceUrl(e.target.value)} />
          </label>
        </div>
      </div>

      <div className="card form-card">
        {placement.subjectId === null ? <p className="muted small">{t('topicsNeedSubject')}</p> : subjectTopics.length === 0 ? (
          <p className="muted small">{t('noSubjectTopics')}</p>
        ) : (
          <Picker
            label={t('subjectTopics')}
            searchLabel={t('searchSubjectTopics')}
            items={subjectTopics.map((x) => ({ id: x.id, label: x.name }))}
            selected={subjectTopicIds.filter((id) => subjectTopics.some((x) => x.id === id))}
            onChange={setSubjectTopicIds}
          />
        )}
      </div>

      <div className="card form-card">
        <Picker
          label={t('navBankTopics')}
          searchLabel={t('searchTopics')}
          items={topics.map((x) => ({ id: x.id, label: x.name }))}
          selected={topicIds}
          onChange={setTopicIds}
        />
      </div>

      <div className="card form-card">
        <h2>{t('appearsIn')}</h2>
        {occurrences.map((o) => (
          <div key={o.key} className="occurrence">
            <select required value={o.examOriginId || ''} onChange={(e) => updateOccurrence(o.key, { examOriginId: Number(e.target.value) })}>
              <option value="">{t('chooseSource')}</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id} disabled={s.id !== o.examOriginId && usedSources.has(s.id)}>
                  {sourceName(s)}
                </option>
              ))}
            </select>
            <input type="url" pattern="https?://.+" placeholder={`${t('sourceLink')} (${t('optional')})`} value={o.sourceUrl}
              onChange={(e) => updateOccurrence(o.key, { sourceUrl: e.target.value })} />
            <input type="text" required maxLength={200} placeholder={t('locator')} value={o.locator}
              onChange={(e) => updateOccurrence(o.key, { locator: e.target.value })} />
            <button type="button" className="btn ghost small" onClick={() => setOccurrences(occurrences.filter((x) => x.key !== o.key))}>
              {t('remove')}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="link"
          onClick={() => setOccurrences([...occurrences, { key: Date.now(), examOriginId: 0, sourceUrl: '', locator: '' }])}
        >
          {t('addSource')}
        </button>
        {' · '}
        <button type="button" className="link" onClick={() => setCreatingSource(true)}>+ {t('newSource')}</button>
      </div>

      {previewing && (
        <QuestionPreview type={type} prompt={prompt} options={options} answerIndex={answerIndex} writtenAnswer={writtenAnswer}
          explanation={explanation} />
      )}

      <div className="form-footer">
        <span>
          {message && (
            <span className="availability bad">
              {message.text}
              {message.existingId && <> · <a href={`#/bank/questions/${message.existingId}`}>{t('openExisting')}</a></>}
            </span>
          )}
        </span>
        <div className="actions">
          <button type="button" className="btn ghost" aria-pressed={previewing} onClick={() => setPreviewing(!previewing)}>
            👁 {previewing ? t('previewHide') : t('preview')}
          </button>
          {onCancel
            ? <button type="button" className="btn ghost" onClick={onCancel}>{t('cancel')}</button>
            : <a className="btn ghost" href={cancelHref}>{t('cancel')}</a>}
          <button type="submit" className="btn primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </div>
      </div>
    </form>
    {/* Outside the question's form, so saving the source does not submit the question. */}
    {creatingSource && (
      <SourceForm source={null} onClose={() => setCreatingSource(false)}
        onSaved={(id, input) => {
          setCreatingSource(false);
          setSources([...sources, { ...input, id, examKey: '', questionCount: 0, mcqCount: 0, updatedAt: new Date().toISOString().replace('T', ' ') }]);
          setOccurrences([...occurrences, { key: Date.now(), examOriginId: id, sourceUrl: input.sourceUrl, locator: '' }]);
        }} />
    )}
    </>
  );
}

/** The question as the site shows it (as on its own page), from what the form holds now. */
function QuestionPreview({ type, prompt, options, answerIndex, writtenAnswer, explanation }: {
  type: QuestionType;
  prompt: string;
  options: string[];
  answerIndex: number;
  writtenAnswer: string;
  explanation: string;
}) {
  const { t, lang } = useI18n();
  return (
    <article className="card detail-card question-preview">
      <p className="muted small question-preview-title">{t('previewTitle')}</p>
      {prompt.trim() ? <QuestionText className="prompt" text={prompt} /> : <p className="muted">{t('previewEmpty')}</p>}
      {type === 'mcq' ? (
        <ul className="options static">
          {options.map((option, i) => (
            <li key={i} className={i === answerIndex ? 'option right' : 'option'}>
              <span className="option-label">{OPTION_LABELS[lang][i] ?? i + 1}</span>
              <span className="option-text"><InlineText text={option} /></span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="answer-block">
          <strong>{t('answer')}</strong>
          <QuestionText text={writtenAnswer} />
        </div>
      )}
      {explanation.trim() && (
        <div className="explanation">
          <strong>{t('explanation')}</strong>
          <QuestionText text={explanation} />
        </div>
      )}
    </article>
  );
}
