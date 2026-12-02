import type { ReportRow } from '../../shared/types';
import { api } from '../api';
import { LoadError, Loading, useLoad } from '../common';
import { PageSizeSelect, Pagination, usePagedList } from '../components';
import { useI18n } from '../i18n';
import { navigate } from '../router';

type View = 'subjects' | 'chapters' | 'topics';
const VIEWS: View[] = ['subjects', 'chapters', 'topics'];

// A row counts as weak once enough answers back it up.
const WEAK_MIN_ANSWERED = 5;
const WEAK_BELOW_PERCENT = 60;

const toneOf = (accuracy: number | null) => (accuracy === null ? '' : accuracy < 50 ? 'bad' : accuracy < 75 ? 'mid' : 'good');

/**
 * Where answers go wrong, by subject, chapter and topic, weakest first.
 * Everyone sees their own; an admin can pick ?user=all or one user.
 */
export function ReportPage({ query, isAdmin }: { query: URLSearchParams; isAdmin: boolean }) {
  const { t, num } = useI18n();
  const userKey = isAdmin ? query.get('user') ?? '' : '';
  const { data: report, error, reload } = useLoad(() => api.report(new URLSearchParams(userKey ? { user: userKey } : {})), [userKey]);

  const view: View = VIEWS.includes(query.get('view') as View) ? query.get('view') as View : 'subjects';
  const classId = Number(query.get('class')) || null;
  const subjectId = Number(query.get('subject')) || null;
  const setFilters = (change: Record<string, string | number | null>) =>
    navigate('/report', { ...Object.fromEntries(query), ...change });

  const all = report ? report[view] : [];
  const rows = all.filter((r) =>
    (!classId || r.classId === classId) && (view === 'subjects' || !subjectId || r.subjectId === subjectId));
  const paged = usePagedList(rows, `${userKey}|${view}|${classId}|${subjectId}`);

  if (error) return <LoadError onRetry={reload} />;
  if (!report) return <Loading />;

  const { totals } = report;
  const answered = totals.correctCount + totals.wrongCount;
  const overall = answered ? Math.round((totals.correctCount / answered) * 1000) / 10 : null;
  // Chapters and topics say more than whole subjects about what to practise.
  const weak = [...report.topics, ...report.chapters]
    .filter((r) => r.correctCount + r.wrongCount >= WEAK_MIN_ANSWERED && (r.accuracyPercent ?? 100) < WEAK_BELOW_PERCENT)
    .sort((a, b) => (a.accuracyPercent ?? 0) - (b.accuracyPercent ?? 0))
    .slice(0, 5);
  const classes = [...new Map(report.subjects.map((r) => [r.classId, r.className])).entries()];
  const subjects = report.subjects.filter((r) => !classId || r.classId === classId);

  return (
    <section className="report">
      <div className="page-head">
        <div>
          <h1>{t('navReport')}</h1>
          <p className="muted small">{t('reportHint')}</p>
        </div>
        {isAdmin && (
          <select className="report-user" value={userKey} onChange={(e) => navigate('/report', { user: e.target.value, view: query.get('view') })}>
            <option value="">{t('myAttempts')}</option>
            <option value="all">{t('everyone')}</option>
            {report.users.map((u) => <option key={u.id} value={u.id}>{u.email ? `${u.name} (${u.email})` : u.name}</option>)}
          </select>
        )}
      </div>

      {totals.attempts === 0 ? <div className="empty"><p>{t('noReport')}</p></div> : (
        <>
          <div className="stats report-stats">
            <div className="stat"><small>{t('reportAttempts')}</small><strong>{num(totals.attempts)}</strong></div>
            <div className="stat"><small>{t('accuracy')}</small><strong>{overall === null ? '—' : `${num(overall)}%`}</strong></div>
            <div className="stat good"><small>{t('correct')}</small><strong>{num(totals.correctCount)}</strong></div>
            <div className="stat bad"><small>{t('wrong')}</small><strong>{num(totals.wrongCount)}</strong></div>
            <div className="stat"><small>{t('skipped')}</small><strong>{num(totals.skippedCount)}</strong></div>
          </div>

          {weak.length > 0 && (
            <div className="card weak-card">
              <h2>{t('needsWork')}</h2>
              <p className="muted small">{t('needsWorkHint', { n: WEAK_BELOW_PERCENT })}</p>
              <ul>
                {weak.map((r) => (
                  <li key={`${r.subjectId}-${r.id}-${r.name}`}>
                    <span>
                      <strong>{r.name}</strong>
                      <span className="muted small"> · {r.subjectName}</span>
                    </span>
                    <span className="weak-numbers">
                      <span className="bad-text">{t('wrongN', { n: r.wrongCount })}</span>
                      <span className="badge wrong">{num(r.accuracyPercent ?? 0)}%</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="toolbar filters">
            <div className="segmented" role="tablist">
              {VIEWS.map((v) => (
                <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'on' : ''}
                  onClick={() => setFilters({ view: v, subject: v === 'subjects' ? null : query.get('subject') })}>
                  {t(v === 'subjects' ? 'navSubjectList' : v === 'chapters' ? 'navChapterList' : 'subjectTopics')}
                  <span className="muted small"> {num(report[v].length)}</span>
                </button>
              ))}
            </div>
            {classes.length > 1 && (
              <select value={classId ?? ''} onChange={(e) => setFilters({ class: e.target.value, subject: null })}>
                <option value="">{t('allClasses')}</option>
                {classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            )}
            {view !== 'subjects' && (
              <select value={subjectId ?? ''} onChange={(e) => setFilters({ subject: e.target.value })}>
                <option value="">{t('allSubjects')}</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            <PageSizeSelect value={paged.pageSize} onChange={paged.setPageSize} />
          </div>

          {rows.length === 0 ? <div className="empty"><p>{t(view === 'topics' ? 'noReportTopics' : 'nothingHere')}</p></div> : (
            <>
              <ul className="topic-stats">
                {paged.pageItems.map((r) => <ReportItem key={r.id} row={r} view={view} />)}
              </ul>
              <Pagination page={paged.page} pageSize={paged.pageSize} total={rows.length} onPage={paged.setPage} />
            </>
          )}
        </>
      )}
    </section>
  );
}

function ReportItem({ row, view }: { row: ReportRow; view: View }) {
  const { t, num } = useI18n();
  const accuracy = row.accuracyPercent;
  return (
    <li className="card topic-row">
      <div className="topic-main">
        <strong>{row.name}</strong>
        <span className="muted small">{view === 'subjects' ? row.className : `${row.subjectName} · ${row.className}`}</span>
        <span className="report-counts small">
          <span className="good-text">{t('correct')} {num(row.correctCount)}</span>
          <span className="bad-text">{t('wrong')} {num(row.wrongCount)}</span>
          <span className="muted">{t('skipped')} {num(row.skippedCount)}</span>
          <span className="muted">· {t('seenN', { n: row.seenCount })}</span>
        </span>
      </div>
      <div className="topic-meter">
        <div className={`meter ${toneOf(accuracy)}`} aria-hidden="true"><span style={{ width: `${accuracy ?? 0}%` }} /></div>
        <span className="topic-percent">{accuracy === null ? '—' : `${num(accuracy)}%`}</span>
      </div>
    </li>
  );
}
