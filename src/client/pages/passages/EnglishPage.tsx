import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { blanksIn, readAnswer } from '../../../shared/passage';
import type { NewPassageAttempt, PassageAttempt, PassageAttemptItem, SelfMark } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { formatDuration, LoadError, Loading, useLoad } from '../../common';
import { Pagination } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';
import { navigate } from '../../router';
import { PassageFilters } from './PassagesBankPage';
import { PassageText } from './PassageText';

// Practice › English: sit English passages (src/shared/passage.ts). Pick a whole paper, one passage from each
// topic, or single passages from the list; type each blank, submit, and see what was right. Sample answers
// and written passages are marked by the student against the answer. Everything here is on the website only.

const SELF_MARKS: SelfMark[] = ['knew', 'partly', 'missed'];
const MARK_LABEL = { knew: 'markKnew', partly: 'markPartly', missed: 'markMissed' } as const;
const SAVE_EVERY_MS = 4000;

function Minutes({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { t, num } = useI18n();
  return (
    <div className="segmented wrap">
      {[null, 10, 20, 45, 90, 180].map((m) => (
        <button key={m ?? 'none'} type="button" className={value === m ? 'on' : ''} onClick={() => onChange(m)}>
          {m === null ? t('noTimeLimit') : t('minutesN', { n: num(m) })}
        </button>
      ))}
    </div>
  );
}

export function EnglishPage({ query }: { query: URLSearchParams }) {
  const { t, num, date } = useI18n();
  const queryKey = query.toString();
  const { data, error, reload } = useLoad(() => Promise.all([api.bank.classes(), api.passages.papers(), api.passages.attempts()]));
  const { data: page } = useLoad(() => api.passages.list(query), [queryKey]);
  const [minutes, setMinutes] = useState<number | null>(null);
  const [topicIds, setTopicIds] = useState<number[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [classes, papers, attempts] = data;
  const klass = classes.find((k) => k.id === Number(query.get('class')));
  const subject = klass?.subjects.find((s) => s.id === Number(query.get('subject')));
  const subjectIds = new Set(papers.map((s) => s.subjectId));
  const shownPapers = papers.filter((s) => (subject ? s.subjectId === subject.id : !klass || klass.subjects.some((x) => x.id === s.subjectId)));

  const start = async (input: NewPassageAttempt) => {
    setBusy(true);
    setNote(null);
    try {
      const { id } = await api.passages.start(input);
      navigate(`/english/${id}`);
    } catch (e) {
      setNote(e instanceof ApiError && e.code === 'no_passages' ? t('passageNoneToSit') : t('genericError'));
      setBusy(false);
    }
  };

  return (
    <section className="english-page">
      <div className="page-head">
        <div>
          <h1>{t('navEnglish')}</h1>
          <p className="muted small">{t('englishHint')}</p>
        </div>
      </div>
      {note && <div className="notice error">{note}</div>}
      <div className="card">
        <h3>{t('englishTime')}</h3>
        <Minutes value={minutes} onChange={setMinutes} />
      </div>

      {shownPapers.length > 0 && (
        <div className="card">
          <h3>{t('englishPapers')}</h3>
          <ul className="english-papers">
            {shownPapers.map((s) => (
              <li key={s.chapterId}>
                <button type="button" className="btn" disabled={busy} onClick={() => start({ chapterId: s.chapterId, minutes })}>
                  {s.chapterName}
                </button>
                <span className="muted small">{t('englishPaperInfo', { n: num(s.count), m: num(s.marks) })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PassageFilters classes={classes.filter((k) => k.subjects.some((s) => subjectIds.has(s.id)) || !subjectIds.size)} query={query} path="/english" />

      {subject && subject.topics.length > 0 && (
        <div className="card">
          <h3>{t('englishByTopic')}</h3>
          <div className="chips">
            {subject.topics.map((x) => (
              <label key={x.id} className={topicIds.includes(x.id) ? 'chip on' : 'chip'}>
                <input type="checkbox" hidden checked={topicIds.includes(x.id)}
                  onChange={() => setTopicIds(topicIds.includes(x.id) ? topicIds.filter((y) => y !== x.id) : [...topicIds, x.id])} />
                {x.name}
              </label>
            ))}
          </div>
          <div className="actions">
            <button type="button" className="btn primary" disabled={!topicIds.length || busy}
              onClick={() => start({ subjectId: subject.id, topicIds, perTopic: 1, minutes })}>{t('englishStartTopics', { n: num(topicIds.length) })}</button>
          </div>
        </div>
      )}

      <div className="card">
        <h3>{t('englishPassages')}</h3>
        {!page ? <Loading /> : page.passages.length === 0 ? <p className="muted">{t('passageNone')}</p> : (
          <>
            <ul className="passage-list">
              {page.passages.map((p) => (
                <li key={p.id} className="passage-row">
                  <label className="check">
                    <input type="checkbox" checked={picked.includes(p.id)}
                      onChange={() => setPicked(picked.includes(p.id) ? picked.filter((x) => x !== p.id) : [...picked, p.id])} />
                    <span>
                      <span className="passage-row-head">
                        {p.topicName && <span className="badge partly">{p.topicName}</span>}
                        <span className="badge">{t(`passageKind_${p.kind}`)}</span>
                        <span className="muted small">{[p.chapterName, p.number !== null && `#${num(p.number)}`].filter(Boolean).join(' ')}</span>
                        <span className="muted small">{t('passageMarks', { n: num(p.marks) })}</span>
                      </span>
                      <span className="passage-row-text">{p.instruction}</span>
                    </span>
                  </label>
                  <button type="button" className="btn small" disabled={busy} onClick={() => start({ passageIds: [p.id], minutes })}>{t('passagePractise')}</button>
                </li>
              ))}
            </ul>
            <Pagination page={page.page} pageSize={page.pageSize} total={page.total}
              onPage={(n) => navigate('/english', { ...Object.fromEntries(query), page: n })} />
            {picked.length > 0 && (
              <div className="actions">
                <button type="button" className="btn primary" disabled={busy} onClick={() => start({ passageIds: picked, minutes })}>
                  {t('englishStartPicked', { n: num(picked.length) })}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {attempts.length > 0 && (
        <div className="card">
          <h3>{t('englishHistory')}</h3>
          <ul className="english-history">
            {attempts.map((a) => (
              <li key={a.id}>
                <a href={`#/english/${a.id}`}>{a.title}</a>
                <span className="muted small">
                  {date(a.startedAt)} · {a.status === 'in_progress' ? t('statusInProgress') : `${num(a.score)} / ${num(a.total)}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Opens a passage straight away from the bank ("Practise"), then goes to the sitting. */
export function EnglishStartPage({ passageId }: { passageId: number }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.passages.start({ passageIds: [passageId], minutes: null })
      .then(({ id }) => { location.replace(`#/english/${id}`); }, () => setFailed(true));
  }, [passageId]);
  return failed ? <div className="notice error">{t('genericError')}</div> : <Loading />;
}

type Responses = Map<number, Record<string, string[]>>;

export function EnglishAttemptPage({ attemptId }: { attemptId: number }) {
  const { data, error, reload, setData } = useLoad(() => api.passages.attempt(attemptId), [attemptId]);
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  return data.status === 'in_progress'
    ? <TakeView attempt={data} onDone={setData} />
    : <ResultView attempt={data} onChange={setData} />;
}

function TakeView({ attempt, onDone }: { attempt: PassageAttempt; onDone: (a: PassageAttempt) => void }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const [responses, setResponses] = useState<Responses>(() => new Map(attempt.items.map((i) => [i.position, i.responses])));
  const changed = useRef(new Set<number>());
  const latest = useRef(responses);
  latest.current = responses;
  const [submitting, setSubmitting] = useState(false);
  const clockOffset = useMemo(() => Date.parse(attempt.serverNow) - Date.now(), [attempt.serverNow]);
  const deadline = attempt.deadlineAt ? Date.parse(attempt.deadlineAt) : null;
  const [now, setNow] = useState(Date.now());

  const itemsFor = (positions: Iterable<number>) =>
    [...positions].map((position) => ({ position, responses: latest.current.get(position) ?? {} }));
  const flush = useCallback(async (keepalive = false) => {
    if (!changed.current.size) return;
    const positions = [...changed.current];
    changed.current.clear();
    await api.passages.save(attempt.id, itemsFor(positions), keepalive).catch(() => positions.forEach((p) => changed.current.add(p)));
  }, [attempt.id]);

  const submit = useCallback(async () => {
    setSubmitting(true);
    try {
      onDone(await api.passages.submit(attempt.id, itemsFor(latest.current.keys())));
    } catch {
      setSubmitting(false);
    }
  }, [attempt.id, onDone]);

  useEffect(() => {
    const timer = setInterval(() => void flush(), SAVE_EVERY_MS);
    const away = () => void flush(true);
    window.addEventListener('pagehide', away);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', away);
      void flush(true);
    };
  }, [flush]);
  useEffect(() => {
    if (deadline === null) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [deadline]);
  const secondsLeft = deadline === null ? null : (deadline - (now + clockOffset)) / 1000;
  useEffect(() => {
    if (secondsLeft !== null && secondsLeft <= 0 && !submitting) void submit();
  }, [secondsLeft !== null && secondsLeft <= 0]);

  const type = (position: number, label: string, part: number, value: string) => {
    setResponses((all) => {
      const next = new Map(all);
      const item = { ...(next.get(position) ?? {}) };
      const parts = [...(item[label] ?? [])];
      parts[part] = value;
      item[label] = parts;
      next.set(position, item);
      return next;
    });
    changed.current.add(position);
  };
  const blankTotal = attempt.items.reduce((n, i) => n + (i.kind === 'gap' ? blanksIn(i.body).length : 0), 0);
  const filled = [...responses.values()].reduce((n, r) => n + Object.values(r).filter((parts) => parts.some((x) => x?.trim())).length, 0);

  const finish = async () => {
    if (filled < blankTotal && !await ask({ message: t('englishSubmitConfirm', { n: num(blankTotal - filled) }) })) return;
    await submit();
  };

  return (
    <section className="english-attempt">
      <div className="page-head sticky-head">
        <div>
          <h1>{attempt.title}</h1>
          <p className="muted small">{t('englishFilled', { a: num(filled), n: num(blankTotal) })} · {t('passageMarks', { n: num(attempt.total) })}</p>
        </div>
        {secondsLeft !== null && (
          <div className={secondsLeft < 60 ? 'timer urgent' : 'timer'} role="timer" aria-label={t('timeLeft')}>
            {formatDuration(secondsLeft, num)}
          </div>
        )}
      </div>
      <ol className="english-items">
        {attempt.items.map((item) => (
          <li key={item.position} className="card english-item">
            <ItemHead item={item} />
            <PassageText body={item.body} box={item.box} mode="take" responses={responses.get(item.position)}
              onType={(label, part, value) => type(item.position, label, part, value)} />
            {item.kind === 'written' && <p className="notice info small">{t('englishWrittenNote')}</p>}
          </li>
        ))}
      </ol>
      <div className="actions">
        <button type="button" className="btn primary" disabled={submitting} onClick={finish}>{t('submit')}</button>
      </div>
    </section>
  );
}

function ItemHead({ item }: { item: PassageAttemptItem }) {
  const { t, num } = useI18n();
  return (
    <>
      <div className="passage-row-head">
        <strong>{num(item.position)}.</strong>
        {item.topicName && <span className="badge partly">{item.topicName}</span>}
        <span className="spacer" />
        <span className="muted small">{t('passageMarks', { n: num(item.marks) })}</span>
      </div>
      <p className="passage-instruction">{item.instruction}</p>
    </>
  );
}

function ResultView({ attempt, onChange }: { attempt: PassageAttempt; onChange: (a: PassageAttempt) => void }) {
  const { t, num } = useI18n();
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);
  const judge = async (position: number, body: Parameters<typeof api.passages.judge>[2]) => {
    setBusy(true);
    try {
      onChange(await api.passages.judge(attempt.id, position, body));
    } finally {
      setBusy(false);
    }
  };
  const percent = attempt.total ? (attempt.score / attempt.total) * 100 : 0;
  return (
    <section className="english-result">
      <div className="page-head">
        <div>
          <h1>{attempt.title}</h1>
          <p className="muted small">{t(attempt.status === 'expired' ? 'englishExpired' : 'englishSubmitted')}</p>
        </div>
        <a className="btn ghost" href="#/english">← {t('navEnglish')}</a>
      </div>
      <div className="card result-summary">
        <strong className="english-score">{num(attempt.score)}<span className="muted"> / {num(attempt.total)}</span></strong>
        <span className="muted">{num(Math.round(percent))}%</span>
        {attempt.toJudge > 0 && <span className="notice info small">{t('englishToJudge', { n: num(attempt.toJudge) })}</span>}
      </div>
      <ol className="english-items">
        {attempt.items.map((item) => {
          const samples = (item.blanks ?? []).filter((b) => readAnswer(b.answer).sample);
          return (
            <li key={item.position} className="card english-item">
              <ItemHead item={item} />
              <PassageText body={item.body} box={item.box} mode="result" responses={item.responses} blanks={item.blanks} judged={item.judged} />
              {samples.length > 0 && (
                <div className="english-judge">
                  <p className="muted small">{t('englishJudgeHint')}</p>
                  {samples.map((b) => {
                    const result = item.judged?.[b.label] ?? 'self';
                    return (
                      <div key={b.label} className="english-judge-row">
                        <span>({b.label})</span>
                        <div className="segmented">
                          <button type="button" disabled={busy} className={result === 'right' ? 'on mark-knew' : 'mark-knew'}
                            onClick={() => judge(item.position, { label: b.label, result: result === 'right' ? 'self' : 'right' })}>✓ {t('englishRight')}</button>
                          <button type="button" disabled={busy} className={result === 'wrong' ? 'on mark-missed' : 'mark-missed'}
                            onClick={() => judge(item.position, { label: b.label, result: result === 'wrong' ? 'self' : 'wrong' })}>✗ {t('englishWrong')}</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {item.kind === 'written' && (
                <>
                  <h4>{t('passageModelAnswer')}</h4>
                  <div className="passage-body passage-model-answer">{item.answer}</div>
                  <fieldset className="self-mark">
                    <legend>{t('selfMarkPrompt')}</legend>
                    <div className="segmented">
                      {SELF_MARKS.map((m) => (
                        <button key={m} type="button" disabled={busy} className={item.selfMark === m ? `on mark-${m}` : `mark-${m}`}
                          onClick={() => judge(item.position, { selfMark: m })}>{t(MARK_LABEL[m])}</button>
                      ))}
                    </div>
                  </fieldset>
                </>
              )}
              <p className="muted small english-item-score">{t('englishItemScore', { a: num(item.score), n: num(item.marks) })}</p>
            </li>
          );
        })}
      </ol>
      <div className="actions">
        <button type="button" className="btn ghost danger" onClick={async () => {
          if (await ask({ message: t('englishDeleteConfirm'), tone: 'danger' })) {
            await api.passages.removeAttempt(attempt.id);
            navigate('/english');
          }
        }}>{t('delete')}</button>
      </div>
    </section>
  );
}
