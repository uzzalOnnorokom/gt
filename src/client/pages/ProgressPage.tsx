import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { useI18n } from '../i18n';

export function ProgressPage() {
  const { t, num } = useI18n();
  const { data: stats, error, reload } = useLoad(api.topicStats);
  if (error) return <LoadError onRetry={reload} />;
  if (!stats) return <Loading />;

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navProgress')}</h1>
          {stats.length > 0 && <p className="muted small">{t('topicsHint')}</p>}
        </div>
      </div>
      {stats.length === 0 ? <div className="empty"><p>{t('noStats')}</p></div> : (
        <ul className="topic-stats">
          {stats.map((s) => {
            const accuracy = s.accuracyPercent;
            const tone = accuracy === null ? '' : accuracy < 50 ? 'bad' : accuracy < 75 ? 'mid' : 'good';
            return (
              <li key={s.slug} className="card topic-row">
                <div className="topic-main">
                  <strong>{s.name}</strong>
                  <span className="muted small">
                    {t('correctOfAnswered', { c: s.correctCount, a: s.answeredCount, n: s.questionCount })}
                  </span>
                </div>
                <div className="topic-meter">
                  <div className={`meter ${tone}`} aria-hidden="true"><span style={{ width: `${accuracy ?? 0}%` }} /></div>
                  <span className="topic-percent">{accuracy === null ? '—' : `${num(accuracy)}%`}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
