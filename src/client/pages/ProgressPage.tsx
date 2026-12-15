import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { Pagination } from '../components';
import { useI18n } from '../i18n';

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

/** How the user did on each tag, the tags practised most recently first, in pages of a size the box sets. */
export function ProgressPage() {
  const { t, num, date } = useI18n();
  const { data: stats, error, reload } = useLoad(api.topicStats);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [size, setSize] = useState(String(DEFAULT_PAGE_SIZE));
  const [page, setPage] = useState(1);
  if (error) return <LoadError onRetry={reload} />;
  if (!stats) return <Loading />;

  const applySize = (event: FormEvent) => {
    event.preventDefault();
    const n = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.round(Number(size)) || DEFAULT_PAGE_SIZE));
    setSize(String(n));
    setPageSize(n);
    setPage(1);
  };
  const current = Math.min(page, Math.max(1, Math.ceil(stats.length / pageSize)));
  const shown = stats.slice((current - 1) * pageSize, current * pageSize);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navProgress')}</h1>
          {stats.length > 0 && <p className="muted small">{t('topicsHint')}</p>}
        </div>
      </div>
      {stats.length === 0 ? <div className="empty"><p>{t('noStats')}</p></div> : (
        <>
          <form className="toolbar" onSubmit={applySize}>
            <label className="page-size-field">
              <span className="muted small">{t('perPageLabel')}</span>
              <input type="number" min={1} max={MAX_PAGE_SIZE} value={size} onChange={(e) => setSize(e.target.value)} />
            </label>
            <button type="submit" className="btn ghost">{t('show')}</button>
            <span className="muted small toolbar-count">{t('tagsN', { n: stats.length })}</span>
          </form>
          <ul className="topic-stats">
            {shown.map((s) => {
              const accuracy = s.accuracyPercent;
              const tone = accuracy === null ? '' : accuracy < 50 ? 'bad' : accuracy < 75 ? 'mid' : 'good';
              return (
                <li key={s.slug} className="card topic-row">
                  <div className="topic-main">
                    <strong>{s.name}</strong>
                    <span className="muted small">
                      {t('correctOfAnswered', { c: s.correctCount, a: s.answeredCount, n: s.questionCount })}
                      {' · '}{t('lastPractised', { d: date(s.lastPractisedAt) })}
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
          <Pagination page={current} pageSize={pageSize} total={stats.length} onPage={setPage} />
        </>
      )}
    </section>
  );
}
