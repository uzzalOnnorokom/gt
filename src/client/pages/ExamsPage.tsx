import { useState } from 'react';
import type { ExamSummary } from '../../shared/types';
import { api, ApiError } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useConfirm } from '../confirm';
import { useI18n } from '../i18n';
import { navigate } from '../router';

// The page lists only the exams in hand: those with a running attempt, and new ones not started yet.
// Exams already taken are picked from a list to take again.
export function ExamsPage() {
  const { t } = useI18n();
  const ask = useConfirm();
  const { data: exams, error, reload } = useLoad(api.exams);
  const [message, setMessage] = useState<string | null>(null);
  const [previousId, setPreviousId] = useState('');

  if (error) return <LoadError onRetry={reload} />;
  if (!exams) return <Loading />;

  const current = exams.filter((e) => e.activeAttemptId || e.attemptCount === 0);
  // Only earlier exams that can be taken again; those that used up their attempts stay in History.
  const previous = exams.filter((e) => !e.activeAttemptId && e.attemptCount > 0
    && (e.maxAttempts === null || e.attemptCount < e.maxAttempts));
  const chosen = previous.find((e) => String(e.id) === previousId);

  const start = async (exam: ExamSummary) => {
    setMessage(null);
    try {
      const { attemptId } = await api.startAttempt(exam.id);
      navigate(`/attempt/${attemptId}`);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'attempt_limit' ? t('attemptLimit') : t('genericError'));
    }
  };

  const archive = async (exam: ExamSummary) => {
    if (!await ask({ message: t('archiveConfirm', { title: exam.title }), tone: 'danger' })) return;
    await api.archiveExam(exam.id).catch(() => setMessage(t('genericError')));
    setPreviousId('');
    reload();
  };

  return (
    <section>
      <div className="page-head">
        <h1>{t('navExams')}</h1>
        <a className="btn primary" href="#/new">+ {t('newExam')}</a>
      </div>
      {message && <div className="notice error">{message}</div>}
      {exams.length === 0 ? (
        <div className="empty">
          <p>{t('noExams')}</p>
          <a className="btn primary" href="#/new">{t('newExam')}</a>
        </div>
      ) : (
        <>
          {current.length === 0 ? (
            <div className="empty"><p>{t('noRunningExams')}</p></div>
          ) : (
            <ul className="cards">
              {current.map((exam) => <ExamCard key={exam.id} exam={exam} onStart={start} onArchive={archive} />)}
            </ul>
          )}

          {previous.length > 0 && (
            <div className="card previous-exams">
              <h2>{t('previousExams')}</h2>
              <p className="muted small">{t('previousExamsHint')}</p>
              <select value={previousId} onChange={(e) => setPreviousId(e.target.value)}>
                <option value="">{t('choosePreviousExam', { n: previous.length })}</option>
                {previous.map((e) => (
                  <option key={e.id} value={e.id}>
                    {`${e.title} · ${e.className} · ${t('questionsN', { n: e.questionCount })} · ${t('attemptsN', { n: e.attemptCount })}`}
                  </option>
                ))}
              </select>
              {chosen && (
                <ul className="cards">
                  <ExamCard key={chosen.id} exam={chosen} onStart={start} onArchive={archive} />
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ExamCard({ exam, onStart, onArchive }: {
  exam: ExamSummary;
  onStart: (exam: ExamSummary) => void;
  onArchive: (exam: ExamSummary) => void;
}) {
  const { t, num } = useI18n();
  const [busy, setBusy] = useState(false);
  const filters = [...exam.subjects, ...exam.chapters, ...exam.topics, ...exam.sources];
  const limitReached = exam.maxAttempts !== null && exam.attemptCount >= exam.maxAttempts && !exam.activeAttemptId;

  return (
    <li className="card exam-card">
      <div className="exam-card-main">
        <h2>{exam.title}</h2>
        <div className="chips">
          <span className="chip class-chip">📚 {exam.className}</span>
          {exam.questionType === 'written' && <span className="chip written-tag">{t('typeWritten')}</span>}
          <span className="chip">{t('questionsN', { n: exam.questionCount })}</span>
          <span className="chip">{exam.timed ? t('minutesN', { n: exam.durationSeconds / 60 }) : t('noTimeLimit')}</span>
          {exam.questionType === 'mcq' && (
            <span className="chip">
              {exam.negativeMarks ? t('negativeN', { n: exam.negativeMarks }) : t('noNegative')}
            </span>
          )}
          <span className="chip">{t(exam.questionSetMode === 'fixed' ? 'modeFixed' : 'modePerAttempt')}</span>
        </div>
        <p className="muted small filters-line">{filters.length ? filters.join(' · ') : t('allQuestions')}</p>
        <p className="muted small">
          {exam.maxAttempts === null
            ? t('attemptsN', { n: exam.attemptCount })
            : t('attemptsOfN', { n: exam.attemptCount, max: num(exam.maxAttempts) })}
        </p>
      </div>
      <div className="exam-card-actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy || limitReached}
          onClick={async () => {
            setBusy(true);
            await onStart(exam);
            setBusy(false);
          }}
        >
          {exam.activeAttemptId ? t('resume') : t('start')}
        </button>
        <button type="button" className="btn ghost small danger" onClick={() => onArchive(exam)}>
          {t('archive')}
        </button>
      </div>
    </li>
  );
}
