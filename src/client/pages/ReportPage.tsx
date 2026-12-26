import { useState } from 'react';
import type { ReportRow } from '../../shared/types';
import { api } from '../api';
import { LoadError, Loading, OPTION_LABELS, useLoad } from '../common';
import { Modal, PageSizeSelect, Pagination, usePagedList } from '../components';
import { useI18n } from '../i18n';
import { InlineText, QuestionText } from '../questionText';
import { navigate } from '../router';

type View = 'subjects' | 'chapters' | 'topics';
const VIEWS: View[] = ['subjects', 'chapters', 'topics'];
const GROUP_OF: Record<View, Group> = { subjects: 'subject', chapters: 'chapter', topics: 'topic' };

type Group = 'subject' | 'chapter' | 'topic' | 'all';
type Result = 'wrong' | 'skipped';
/** Which answers to list: a report row's wrong or skipped ones, or all of them (group 'all'). */
type Drill = { group: Group; id: number; result: Result; title: string };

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
  const [drill, setDrill] = useState<Drill | null>(null);

  if (error) return <LoadError onRetry={reload} />;
  if (!report) return <Loading />;

  const { totals } = report;
  const answered = totals.correctCount + totals.wrongCount;
  const overall = answered ? Math.round((totals.correctCount / answered) * 1000) / 10 : null;
  // Chapters and topics say more than whole subjects about what to practise.
  const weak = [
    ...report.topics.map((r) => ({ ...r, group: 'topic' as const })),
    ...report.chapters.map((r) => ({ ...r, group: 'chapter' as const })),
  ]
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
          <p className="muted small">{t('reportHint')} {t('reportMcqOnly')}</p>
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
            <button type="button" className="stat bad stat-button" disabled={!totals.wrongCount}
              onClick={() => setDrill({ group: 'all', id: 0, result: 'wrong', title: t('allWrongAnswers') })}>
              <small>{t('wrong')} ›</small><strong>{num(totals.wrongCount)}</strong>
            </button>
            <button type="button" className="stat stat-button" disabled={!totals.skippedCount}
              onClick={() => setDrill({ group: 'all', id: 0, result: 'skipped', title: t('allSkippedAnswers') })}>
              <small>{t('skipped')} ›</small><strong>{num(totals.skippedCount)}</strong>
            </button>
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
                      <button type="button" className="link bad-text"
                        onClick={() => setDrill({ group: r.group, id: r.id, result: 'wrong', title: r.name })}>
                        {t('wrongN', { n: r.wrongCount })} ›
                      </button>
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
                {paged.pageItems.map((r) => (
                  <ReportItem key={r.id} row={r} view={view}
                    onOpen={(result) => setDrill({ group: GROUP_OF[view], id: r.id, result, title: r.name })} />
                ))}
              </ul>
              <Pagination page={paged.page} pageSize={paged.pageSize} total={rows.length} onPage={paged.setPage} />
            </>
          )}
        </>
      )}

      {drill && <DrillDialog drill={drill} userKey={userKey} onClose={() => setDrill(null)} />}
    </section>
  );
}

/** The wrong or skipped questions behind one count, with what was picked and the right answer. */
function DrillDialog({ drill, userKey, onClose }: { drill: Drill; userKey: string; onClose: () => void }) {
  const { t, lang, date } = useI18n();
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({
    group: drill.group, id: String(drill.id), result: drill.result, page: String(page), ...(userKey ? { user: userKey } : {}),
  });
  const { data, error, reload } = useLoad(() => api.reportQuestions(params), [params.toString()]);
  // With someone else's or everyone's answers, say whose each one is.
  const showWho = Boolean(userKey);

  return (
    <Modal title={drill.group === 'all' ? drill.title : `${drill.title} · ${t(drill.result === 'wrong' ? 'wrong' : 'skipped')}`}
      onClose={onClose} wide>
      {error ? <LoadError onRetry={reload} /> : !data ? <Loading /> : data.items.length === 0 ? (
        <p className="muted">{t('nothingHere')}</p>
      ) : (
        <>
          <p className="muted small">{t('drillCount', { n: data.total })}</p>
          <ol className="review-list drill-list">
            {data.items.map((q, n) => (
              <li key={`${q.attemptId}-${n}`} className={`card review-item ${drill.result}`}>
                <div className="question-head">
                  <span className="muted small">
                    {showWho && <>{q.userName} · </>}{q.examTitle} · {date(q.answeredAt)}
                  </span>
                  <a className="small" href={`#/attempt/${q.attemptId}`} onClick={onClose}>{t('openAttempt')} ›</a>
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
                        {option === q.selectedOption && <span className="option-tag">{t(showWho ? 'theirAnswer' : 'yourAnswer')}</span>}
                      </li>
                    );
                  })}
                </ul>
                {q.selectedOption === null && <p className="muted small">{t('notAnswered')}</p>}
                <div className="explanation">
                  <strong>{t('explanation')}</strong>
                  <QuestionText text={q.explanation} />
                </div>
              </li>
            ))}
          </ol>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </Modal>
  );
}

function ReportItem({ row, view, onOpen }: { row: ReportRow; view: View; onOpen: (result: Result) => void }) {
  const { t, num } = useI18n();
  const accuracy = row.accuracyPercent;
  return (
    <li className="card topic-row">
      <div className="topic-main">
        <strong>{row.name}</strong>
        <span className="muted small">{view === 'subjects' ? row.className : `${row.subjectName} · ${row.className}`}</span>
        <span className="report-counts small">
          <span className="good-text">{t('correct')} {num(row.correctCount)}</span>
          <button type="button" className="link bad-text" disabled={!row.wrongCount} onClick={() => onOpen('wrong')}>
            {t('wrong')} {num(row.wrongCount)}{row.wrongCount > 0 && ' ›'}
          </button>
          <button type="button" className="link muted" disabled={!row.skippedCount} onClick={() => onOpen('skipped')}>
            {t('skipped')} {num(row.skippedCount)}{row.skippedCount > 0 && ' ›'}
          </button>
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
