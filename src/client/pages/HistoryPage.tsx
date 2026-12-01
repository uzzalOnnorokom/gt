import { api } from '../api';
import { formatDuration, LoadError, Loading, useLoad } from '../common';
import { useI18n } from '../i18n';

export function HistoryPage() {
  const { t, num, date } = useI18n();
  const { data: attempts, error, reload } = useLoad(api.history);
  if (error) return <LoadError onRetry={reload} />;
  if (!attempts) return <Loading />;

  return (
    <section>
      <div className="page-head"><h1>{t('navHistory')}</h1></div>
      {attempts.length === 0 ? <div className="empty"><p>{t('noHistory')}</p></div> : (
        <ul className="history">
          {attempts.map((a) => (
            <li key={a.attemptId}>
              <a className="card history-row" href={`#/attempt/${a.attemptId}`}>
                <div className="history-main">
                  <strong>{a.examTitle}</strong>
                  <span className="muted small">{date(a.startedAt)}</span>
                </div>
                <span className={`badge ${a.status}`}>{t(`status_${a.status}`)}</span>
                {a.status === 'in_progress' ? <span className="history-score">{t('resume')} →</span> : (
                  <div className="history-score">
                    <strong>{num(a.score)} / {num(a.fullMarks)}</strong>
                    <span className="muted small">
                      {t('correct')} {num(a.correctCount)} · {t('wrong')} {num(a.wrongCount)} · {t('skipped')} {num(a.skippedCount)}
                      {' · '}{formatDuration(a.timeTakenSeconds ?? 0, num)}
                    </span>
                  </div>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
