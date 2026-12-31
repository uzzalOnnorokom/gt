import { useState } from 'react';
import type { HistoryItem } from '../../shared/types';
import { api } from '../api';
import { formatDuration, LoadError, Loading, useLoad } from '../common';
import { PageSizeSelect, Pagination } from '../components';
import { useI18n } from '../i18n';
import { navigate } from '../router';
import { DeleteAttemptDialog } from './DeleteAttemptDialog';
import { EnglishAttemptRows } from './passages/EnglishPage';

// History has two tabs: exams (questions) and English sittings (passages), which are kept apart on the server.
export function HistoryPage({ query, isAdmin }: { query: URLSearchParams; isAdmin: boolean }) {
  return query.get('tab') === 'english' ? <EnglishHistory query={query} /> : <ExamHistory query={query} isAdmin={isAdmin} />;
}

function HistoryTabs({ active }: { active: 'exams' | 'english' }) {
  const { t } = useI18n();
  return (
    <nav className="tabs add-tabs">
      <a href="#/history" className={active === 'exams' ? 'tab on' : 'tab'}>{t('historyTabExams')}</a>
      <a href="#/history?tab=english" className={active === 'english' ? 'tab on' : 'tab'}>{t('navEnglish')}</a>
    </nav>
  );
}

function EnglishHistory({ query }: { query: URLSearchParams }) {
  const { t, num } = useI18n();
  const pageNumber = Math.max(1, Number(query.get('page')) || 1);
  const { data: page, error, reload } = useLoad(() => api.passages.attempts(pageNumber), [pageNumber]);
  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navHistory')}</h1>
          {page && <span className="muted small">{t('historyN', { n: num(page.total) })}</span>}
        </div>
      </div>
      <HistoryTabs active="english" />
      {error ? <LoadError onRetry={reload} /> : !page ? <Loading /> : page.total === 0 ? (
        <div className="empty"><p>{t('englishNoHistory')} <a href="#/english">{t('navEnglish')} →</a></p></div>
      ) : (
        <EnglishAttemptRows page={page} onPage={(p) => navigate('/history', { tab: 'english', page: p })} />
      )}
    </section>
  );
}

function ExamHistory({ query, isAdmin }: { query: URLSearchParams; isAdmin: boolean }) {
  const { t, num, date } = useI18n();
  const queryKey = query.toString();
  const { data: page, error, reload } = useLoad(() => api.history(query), [queryKey]);
  const [deleting, setDeleting] = useState<HistoryItem | null>(null);

  const setFilters = (change: Record<string, string | number | null>) =>
    navigate('/history', { ...Object.fromEntries(query), page: null, ...change });
  const setFilter = (key: string, value: string | number | null) => setFilters({ [key]: value });
  // An admin looking past their own attempts sees whose each one is.
  const othersShown = isAdmin && Boolean(query.get('user'));
  const filtered = Boolean(query.get('exam') || query.get('status') || query.get('user'));
  // Clearing filters keeps the chosen page size.
  const clearFilters = () => navigate('/history', { size: query.get('size') });

  if (error) return <LoadError onRetry={reload} />;
  if (!page) return <Loading />;
  const attempts = page.items;

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('navHistory')}</h1>
          <span className="muted small">{t('historyN', { n: page.total })}</span>
        </div>
      </div>
      <HistoryTabs active="exams" />

      {(page.exams.length > 0 || page.users.length > 0 || filtered) && (
        <div className="toolbar filters">
          {isAdmin && (
            <select value={query.get('user') ?? ''} onChange={(e) => setFilters({ user: e.target.value, exam: null })}>
              <option value="">{t('myAttempts')}</option>
              <option value="all">{t('everyone')}</option>
              {page.users.map((u) => (
                <option key={u.id} value={u.id}>{u.email ? `${u.name} (${u.email})` : u.name}</option>
              ))}
            </select>
          )}
          <select value={query.get('exam') ?? ''} onChange={(e) => setFilter('exam', e.target.value)}>
            <option value="">{t('allExams')}</option>
            {page.exams.map((x) => (
              <option key={x.id} value={x.id}>{othersShown ? `${x.title} · ${x.ownerName}` : x.title}</option>
            ))}
          </select>
          <select value={query.get('status') ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">{t('allStatuses')}</option>
            <option value="submitted">{t('status_submitted')}</option>
            <option value="expired">{t('status_expired')}</option>
            <option value="in_progress">{t('status_in_progress')}</option>
          </select>
          <PageSizeSelect value={page.pageSize} onChange={(size) => setFilter('size', size)} />
          {filtered && (
            <button type="button" className="link small" onClick={clearFilters}>{t('clearFilters')}</button>
          )}
        </div>
      )}

      {attempts.length === 0 ? <div className="empty"><p>{t(filtered ? 'nothingHere' : 'noHistory')}</p></div> : (
        <>
          <ul className="history">
            {attempts.map((a) => {
              // Someone else's running attempt cannot be opened until it ends.
              const running = a.status === 'in_progress';
              const othersRunning = running && othersShown && a.userId !== page.viewerId;
              return (
                <li key={a.attemptId} className={isAdmin ? 'with-delete' : undefined}>
                  <a className="card history-row" href={othersRunning ? undefined : `#/attempt/${a.attemptId}`}>
                    <div className="history-main">
                      <strong>
                        {a.examTitle}
                        {a.examType === 'written' && <> <span className="badge written-tag">{t('typeWritten')}</span></>}
                      </strong>
                      <span className="muted small">
                        {othersShown && <>{a.userName} · </>}{date(a.startedAt)}
                      </span>
                    </div>
                    <span className={`badge ${a.status}`}>{t(`status_${a.status}`)}</span>
                    {running ? (
                      !othersRunning && <span className="history-score">{t('resume')} →</span>
                    ) : (
                      a.examType === 'written' ? (
                        <div className="history-score">
                          <strong>{t('knewOf', { a: num(a.knewCount), n: num(a.questionCount) })}</strong>
                          <span className="muted small">
                            {t('markPartly')} {num(a.partlyCount)} · {t('markMissed')} {num(a.missedCount)}
                            {' · '}{formatDuration(a.timeTakenSeconds ?? 0, num)}
                          </span>
                        </div>
                      ) : (
                      <div className="history-score">
                        <strong>{num(a.score)} / {num(a.fullMarks)}</strong>
                        <span className="muted small">
                          {t('correct')} {num(a.correctCount)} · {t('wrong')} {num(a.wrongCount)} · {t('skipped')} {num(a.skippedCount)}
                          {' · '}{formatDuration(a.timeTakenSeconds ?? 0, num)}
                        </span>
                      </div>
                      )
                    )}
                  </a>
                  {isAdmin && (
                    <button type="button" className="btn ghost small danger row-delete" aria-label={t('hardDeleteTitle')}
                      title={t('hardDeleteTitle')} onClick={() => setDeleting(a)}>🗑</button>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination page={page.page} pageSize={page.pageSize} total={page.total} onPage={(p) => setFilter('page', p)} />
        </>
      )}

      {deleting && (
        <DeleteAttemptDialog
          attemptId={deleting.attemptId}
          examId={deleting.examId}
          examTitle={deleting.examTitle}
          examAttemptCount={deleting.examAttemptCount}
          onClose={() => setDeleting(null)}
          onDeleted={(target) => {
            setDeleting(null);
            // The exam filter would point at an exam that no longer exists.
            if (target === 'exam' && query.get('exam')) setFilters({ exam: null });
            else reload();
          }}
        />
      )}
    </section>
  );
}
