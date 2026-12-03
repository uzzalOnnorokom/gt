import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AnswerChange, Attempt, AttemptQuestion } from '../../shared/types';
import { api, ApiError } from '../api';
import { formatDuration, LoadError, Loading, OPTION_LABELS, useLoad } from '../common';
import { useConfirm } from '../confirm';
import { InlineText, QuestionText } from '../questionText';
import { DeleteAttemptDialog } from './DeleteAttemptDialog';
import { useI18n } from '../i18n';
import { navigate } from '../router';

const SAVE_EVERY_MS = 4000;
const ADVANCE_DELAY_MS = 300;

type View = 'single' | 'list';

function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The choice still applies until the page reloads.
  }
}

export function AttemptPage({ attemptId, isAdmin }: { attemptId: number; isAdmin: boolean }) {
  const { data: attempt, error, reload } = useLoad(() => api.attempt(attemptId), [attemptId]);
  if (error) return <LoadError onRetry={reload} />;
  if (!attempt) return <Loading />;
  return attempt.status === 'in_progress'
    ? <TakeView attempt={attempt} onFinished={reload} />
    : <ReviewView attempt={attempt} isAdmin={isAdmin} />;
}

type Answer = { selectedOption: string | null; markedForReview: boolean };

function TakeView({ attempt, onFinished }: { attempt: Attempt; onFinished: () => void }) {
  const { t, num, lang } = useI18n();
  const ask = useConfirm();
  const labels = OPTION_LABELS[lang];
  const questions = attempt.questions;

  const [answers, setAnswers] = useState(
    () => new Map<number, Answer>(questions.map((q) => [q.position, {
      selectedOption: q.selectedOption,
      markedForReview: q.markedForReview,
    }])),
  );
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dirty = useRef(new Set<number>());
  const saving = useRef(false);
  const submitting = useRef(false);
  const [index, setIndex] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [view, setView] = useState<View>(() => (readPreference('examView') === 'list' ? 'list' : 'single'));
  const [autoAdvance, setAutoAdvance] = useState(() => readPreference('autoAdvance') !== 'off');
  const advanceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(advanceTimer.current), []);

  // The countdown follows the server clock, not the device clock.
  const clockOffset = useMemo(() => Date.parse(attempt.serverNow) - Date.now(), [attempt.serverNow]);
  const deadline = Date.parse(attempt.deadlineAt);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const secondsLeft = (deadline - (now + clockOffset)) / 1000;

  const changesFor = (positions: Iterable<number>): AnswerChange[] =>
    [...positions].map((position) => ({ position, ...answersRef.current.get(position)! }));

  const flush = useCallback(async (keepalive = false) => {
    if (saving.current || submitting.current || dirty.current.size === 0) return;
    const changes = changesFor(dirty.current);
    dirty.current.clear();
    saving.current = true;
    setSaveState('saving');
    try {
      await api.saveAnswers(attempt.id, changes, keepalive);
      setSaveState('saved');
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'time_up' || e.code === 'attempt_closed')) {
        onFinished();
        return;
      }
      changes.forEach((c) => dirty.current.add(c.position));
      setSaveState('failed');
    } finally {
      saving.current = false;
    }
  }, [attempt.id, onFinished]);

  useEffect(() => {
    const timer = setInterval(() => void flush(), SAVE_EVERY_MS);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush(true);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flush]);

  const submit = useCallback(async (confirmFirst: boolean) => {
    if (submitting.current) return;
    if (confirmFirst) {
      const unanswered = [...answersRef.current.values()].filter((a) => a.selectedOption === null).length;
      const ok = await ask({
        title: t('submitTitle'),
        message: unanswered ? t('submitConfirm', { n: unanswered }) : t('submitConfirmAll'),
        confirmLabel: t('submit'),
      });
      // Time may have run out, and the attempt been submitted, while the dialog was open.
      if (!ok || submitting.current) return;
    }
    submitting.current = true;
    setIsSubmitting(true);
    try {
      // Send every answer: a save still in flight might otherwise arrive after the attempt closes.
      await api.submit(attempt.id, changesFor(answersRef.current.keys()));
      onFinished();
    } catch {
      submitting.current = false;
      setIsSubmitting(false);
      setSaveState('failed');
    }
  }, [attempt.id, onFinished, t, ask]);

  useEffect(() => {
    if (secondsLeft <= 1) void submit(false);
  }, [secondsLeft <= 1, submit]);

  const update = (position: number, change: Partial<Answer>) => {
    setAnswers((current) => {
      const next = new Map(current);
      next.set(position, { ...current.get(position)!, ...change });
      return next;
    });
    dirty.current.add(position);
  };

  const choose = (questionIndex: number, option: string) => {
    update(questions[questionIndex].position, { selectedOption: option });
    clearTimeout(advanceTimer.current);
    if (view === 'single' && autoAdvance && questionIndex < questions.length - 1) {
      // Move on only if the user is still on the question they just answered.
      advanceTimer.current = setTimeout(
        () => setIndex((i) => (i === questionIndex ? questionIndex + 1 : i)),
        ADVANCE_DELAY_MS,
      );
    }
  };

  const changeView = (next: View) => {
    setView(next);
    writePreference('examView', next);
    if (next === 'list') {
      requestAnimationFrame(() => document.getElementById(`q-${questions[index].position}`)?.scrollIntoView());
    }
  };

  const changeAutoAdvance = (on: boolean) => {
    setAutoAdvance(on);
    writePreference('autoAdvance', on ? 'on' : 'off');
  };

  const goTo = (i: number) => {
    setIndex(i);
    if (view === 'list') {
      document.getElementById(`q-${questions[i].position}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const question = questions[index];

  useEffect(() => {
    if (view !== 'single') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'ArrowRight') setIndex((i) => Math.min(i + 1, questions.length - 1));
      else if (event.key === 'ArrowLeft') setIndex((i) => Math.max(i - 1, 0));
      else {
        const choice = Number(event.key) - 1;
        if (choice >= 0 && choice < question.options.length) choose(index, question.options[choice]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const answeredCount = [...answers.values()].filter((a) => a.selectedOption !== null).length;
  const urgent = secondsLeft <= 60;

  return (
    <section className="take">
      <div className="take-bar">
        <div>
          <h1 className="take-title">{attempt.examTitle}</h1>
          <span className="muted small">
            {t('answeredOf', { a: answeredCount, n: questions.length })}
            {' · '}
            <span className={saveState === 'failed' ? 'save-state bad' : 'save-state'}>
              {saveState === 'saving' ? t('saving') : saveState === 'saved' ? t('saved') : saveState === 'failed' ? t('saveFailed') : ''}
            </span>
          </span>
        </div>
        <div className={urgent ? 'timer urgent' : 'timer'} role="timer" aria-label={t('timeLeft')}>
          <small>{t('timeLeft')}</small>
          <strong>{formatDuration(secondsLeft, num)}</strong>
        </div>
        <button type="button" className="btn primary" disabled={isSubmitting} onClick={() => submit(true)}>
          {isSubmitting ? t('submitting') : t('submit')}
        </button>
      </div>

      <div className={`take-body ${view}`}>
        {view === 'single' ? (
          <QuestionCard
            number={index + 1}
            question={question}
            answer={answers.get(question.position)!}
            labels={labels}
            onChoose={(option) => choose(index, option)}
            onChange={(change) => update(question.position, change)}
          >
            <div className="question-foot">
              <button type="button" className="btn ghost" disabled={index === 0} onClick={() => setIndex(index - 1)}>
                ← {t('prev')}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={index === questions.length - 1}
                onClick={() => setIndex(index + 1)}
              >
                {t('next')} →
              </button>
            </div>
          </QuestionCard>
        ) : (
          <div className="question-list">
            {questions.map((q, i) => (
              <QuestionCard
                key={q.position}
                number={i + 1}
                question={q}
                answer={answers.get(q.position)!}
                labels={labels}
                onChoose={(option) => choose(i, option)}
                onChange={(change) => update(q.position, change)}
              />
            ))}
            <button type="button" className="btn primary submit-end" disabled={isSubmitting} onClick={() => submit(true)}>
              {isSubmitting ? t('submitting') : t('submit')}
            </button>
          </div>
        )}

        <aside className="card palette-card">
          <div className="segmented view-switch">
            {(['single', 'list'] as const).map((v) => (
              <button key={v} type="button" className={view === v ? 'on' : ''} onClick={() => changeView(v)}>
                {t(v === 'single' ? 'viewSingle' : 'viewList')}
              </button>
            ))}
          </div>
          {view === 'single' && (
            <label className="auto-advance">
              <input type="checkbox" checked={autoAdvance} onChange={(e) => changeAutoAdvance(e.target.checked)} />
              {t('autoAdvance')}
            </label>
          )}
          <div className="palette">
            {questions.map((q, i) => {
              const a = answers.get(q.position)!;
              const classes = ['cell'];
              if (a.selectedOption !== null) classes.push('answered');
              if (a.markedForReview) classes.push('marked');
              if (view === 'single' && i === index) classes.push('current');
              return (
                <button key={q.position} type="button" className={classes.join(' ')} onClick={() => goTo(i)}>
                  {num(i + 1)}
                </button>
              );
            })}
          </div>
          {view === 'single' && <p className="muted small keyboard-hint">{t('keyboardHint')}</p>}
        </aside>
      </div>
    </section>
  );
}

function QuestionCard({ number, question, answer, labels, onChoose, onChange, children }: {
  number: number;
  question: AttemptQuestion;
  answer: Answer;
  labels: string[];
  onChoose: (option: string) => void;
  onChange: (change: Partial<Answer>) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <article id={`q-${question.position}`} className="card question-card">
      <div className="question-head">
        <span className="q-number">{t('questionN', { n: number })}</span>
        <label className="review-toggle">
          <input
            type="checkbox"
            checked={answer.markedForReview}
            onChange={(e) => onChange({ markedForReview: e.target.checked })}
          />
          {t('markReview')}
        </label>
      </div>
      <QuestionText className="prompt" text={question.prompt} />
      <div className="options" role="radiogroup">
        {question.options.map((option, i) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={answer.selectedOption === option}
            className={answer.selectedOption === option ? 'option chosen' : 'option'}
            onClick={() => onChoose(option)}
          >
            <span className="option-label">{labels[i] ?? i + 1}</span>
            <span className="option-text"><InlineText text={option} /></span>
          </button>
        ))}
      </div>
      {answer.selectedOption !== null && (
        <button type="button" className="link clear-answer" onClick={() => onChange({ selectedOption: null })}>
          {t('clearAnswer')}
        </button>
      )}
      {children}
    </article>
  );
}

type ReviewFilter = 'all' | 'wrong' | 'skipped';

function ReviewView({ attempt, isAdmin }: { attempt: Attempt; isAdmin: boolean }) {
  const { t, num, lang } = useI18n();
  const [deleting, setDeleting] = useState(false);
  const result = attempt.result!;
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [message, setMessage] = useState<string | null>(null);

  const isWrong = (q: AttemptQuestion) => q.selectedOption !== null && q.selectedOption !== q.answer;
  const shown = attempt.questions.filter((q) =>
    filter === 'all' || (filter === 'wrong' ? isWrong(q) : q.selectedOption === null));
  const percent = result.fullMarks ? Math.max(0, (result.score / result.fullMarks) * 100) : 0;

  const retake = async () => {
    setMessage(null);
    try {
      const { attemptId } = await api.startAttempt(attempt.examId);
      navigate(`/attempt/${attemptId}`);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'attempt_limit' ? t('attemptLimit') : t('genericError'));
    }
  };

  return (
    <section className="review">
      <div className="page-head">
        <div>
          <h1>{attempt.examTitle}</h1>
          {attempt.ownerName && <span className="muted small">{t('attemptBy', { name: attempt.ownerName })} · </span>}
          <span className={`badge ${result.status}`}>{t(`status_${result.status}`)}</span>
          <span className="muted small"> · {t('timeTaken')}: {formatDuration(result.timeTakenSeconds ?? 0, num)}</span>
        </div>
        {attempt.ownerName ? (
          <div className="actions">
            <button type="button" className="btn ghost" onClick={() => history.back()}>← {t('navHistory')}</button>
            {isAdmin && <button type="button" className="btn ghost danger" onClick={() => setDeleting(true)}>{t('delete')}</button>}
          </div>
        ) : (
          <div className="actions">
            <a className="btn ghost" href="#/">{t('backToExams')}</a>
            {isAdmin && <button type="button" className="btn ghost danger" onClick={() => setDeleting(true)}>{t('delete')}</button>}
            <button type="button" className="btn primary" onClick={retake}>{t('retake')}</button>
          </div>
        )}
        {deleting && (
          <DeleteAttemptDialog
            attemptId={attempt.id}
            examId={attempt.examId}
            examTitle={attempt.examTitle}
            onClose={() => setDeleting(false)}
            onDeleted={() => navigate('/history')}
          />
        )}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="stats">
        <div className="stat score-stat">
          <small>{t('score')}</small>
          <strong>{num(result.score)}<span className="muted"> / {num(result.fullMarks)}</span></strong>
          <div className="meter" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
        </div>
        <div className="stat good"><small>{t('correct')}</small><strong>{num(result.correctCount)}</strong></div>
        <div className="stat bad"><small>{t('wrong')}</small><strong>{num(result.wrongCount)}</strong></div>
        <div className="stat"><small>{t('skipped')}</small><strong>{num(result.skippedCount)}</strong></div>
      </div>
      <p className="muted small">
        {attempt.negativeMarks ? t('negativeN', { n: attempt.negativeMarks }) : t('noNegative')}
      </p>

      <div className="segmented filter-tabs">
        {(['all', 'wrong', 'skipped'] as const).map((f) => (
          <button key={f} type="button" className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {t(f === 'all' ? 'showAll' : f === 'wrong' ? 'showWrong' : 'showSkipped')}
          </button>
        ))}
      </div>

      {shown.length === 0 ? <p className="muted pad">{t('nothingHere')}</p> : (
        <ol className="review-list">
          {shown.map((q) => {
            const state = q.selectedOption === null ? 'skipped' : isWrong(q) ? 'wrong' : 'right';
            return (
              <li key={q.position} className={`card review-item ${state}`}>
                <div className="question-head">
                  <span className="q-number">{t('questionN', { n: q.position })}</span>
                  <span className={`badge ${state}`}>
                    {t(state === 'right' ? 'correct' : state === 'wrong' ? 'wrong' : 'skipped')}
                  </span>
                </div>
                <QuestionText className="prompt" text={q.prompt} />
                <ul className="options static">
                  {q.options.map((option, i) => {
                    const classes = ['option'];
                    if (option === q.answer) classes.push('right');
                    else if (option === q.selectedOption) classes.push('wrong');
                    return (
                      <li key={option} className={classes.join(' ')}>
                        <span className="option-label">{OPTION_LABELS[lang][i] ?? i + 1}</span>
                        <span className="option-text"><InlineText text={option} /></span>
                        {option === q.selectedOption && <span className="option-tag">{t('yourAnswer')}</span>}
                      </li>
                    );
                  })}
                </ul>
                {q.selectedOption === null && <p className="muted small">{t('notAnswered')}</p>}
                <div className="explanation">
                  <strong>{t('explanation')}</strong>
                  <QuestionText text={q.explanation ?? ''} />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
