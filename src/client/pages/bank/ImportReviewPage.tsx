import { useMemo, useState } from 'react';
import type { BankSource, BankTopic, ClassNode, ImportDetail, ImportRow } from '../../../shared/types';
import { api } from '../../api';
import { LoadError, Loading, OPTION_LABELS, useLoad } from '../../common';
import { Modal, placementText } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n, type TextKey } from '../../i18n';
import { findMarkup } from '../../markup';
import { InlineText, QuestionText } from '../../questionText';
import { navigate } from '../../router';
import { QuestionForm } from './QuestionFormPage';
import { sourceName } from './SourcesPage';

const APPROVE_PER_REQUEST = 25;

type Tab = 'pending' | 'problems' | 'duplicates' | 'approved' | 'rejected' | 'all';

const isDuplicate = (row: ImportRow) => row.duplicateOf !== null || row.duplicateRow !== null;
const isReady = (row: ImportRow) => row.status === 'pending' && row.problems.length === 0 && !isDuplicate(row);

const TABS: { key: Tab; label: TextKey; match: (row: ImportRow) => boolean }[] = [
  { key: 'pending', label: 'tabPending', match: (r) => r.status === 'pending' },
  { key: 'problems', label: 'tabProblems', match: (r) => r.status === 'pending' && r.problems.length > 0 },
  { key: 'duplicates', label: 'tabDuplicates', match: (r) => r.status === 'pending' && isDuplicate(r) },
  { key: 'approved', label: 'tabApproved', match: (r) => r.status === 'approved' },
  { key: 'rejected', label: 'tabRejected', match: (r) => r.status === 'rejected' },
  { key: 'all', label: 'showAll', match: () => true },
];

export function ImportReviewPage({ importId }: { importId: number }) {
  const { data, error, reload } = useLoad(
    () => Promise.all([api.imports.get(importId), api.bank.topics(), api.bank.sources(), api.bank.classes()]),
    [importId],
  );
  if (error) return <LoadError onRetry={reload} />;
  if (!data) return <Loading />;
  const [detail, topics, sources, classes] = data;
  return <Review detail={detail} topics={topics} sources={sources} classes={classes} reload={reload} />;
}

function Review({ detail, topics, sources, classes, reload }: {
  classes: ClassNode[];
  detail: ImportDetail;
  topics: BankTopic[];
  sources: BankSource[];
  reload: () => void;
}) {
  const { t, num, date } = useI18n();
  const ask = useConfirm();
  const [tab, setTab] = useState<Tab>('pending');
  const [selected, setSelected] = useState<number[]>([]);
  const [editing, setEditing] = useState<ImportRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const rows = detail.rows;
  const shown = rows.filter(TABS.find((x) => x.key === tab)!.match);
  const ready = rows.filter(isReady);
  const topicName = useMemo(() => new Map(topics.map((x) => [x.id, x.name])), [topics]);
  const sourceById = useMemo(() => new Map(sources.map((x) => [x.id, x])), [sources]);
  // Every class, subject and chapter id → its name, for showing where a draft will go.
  const placeName = useMemo(() => new Map(classes.flatMap((k) => [
    [`class:${k.id}`, k.name] as const,
    ...k.subjects.flatMap((s) => [
      [`subject:${s.id}`, s.name] as const,
      ...s.chapters.map((h) => [`chapter:${h.id}`, h.name] as const),
    ]),
  ])), [classes]);

  const act = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      if (text) setMessage({ text });
    } catch {
      setMessage({ text: t('genericError'), bad: true });
    }
    setSelected([]);
    setBusy(false);
    reload();
  };

  const approve = (ids: number[]) => act(async () => {
    let approved = 0;
    let skipped = 0;
    for (let i = 0; i < ids.length; i += APPROVE_PER_REQUEST) {
      const result = await api.imports.approve(detail.id, ids.slice(i, i + APPROVE_PER_REQUEST));
      approved += result.approved.length;
      skipped += result.skipped.length;
    }
    return t('approveResult', { a: approved, s: skipped });
  });
  const reject = (ids: number[]) => act(async () => {
    await api.imports.reject(detail.id, ids);
    return null;
  });
  const reopen = (ids: number[]) => act(async () => {
    await api.imports.reopen(detail.id, ids);
    return null;
  });
  const removeImport = async () => {
    if (!await ask({ message: t('deleteImportConfirm'), tone: 'danger' })) return;
    await api.imports.remove(detail.id);
    navigate('/bank/imports');
  };

  const toggle = (id: number) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const selectable = shown.filter((r) => r.status === 'pending');

  return (
    <section className="import-review">
      <a className="back-link" href="#/bank/imports">← {t('backToList')}</a>
      <div className="page-head">
        <div>
          <h1>{detail.fileName}</h1>
          <span className="muted small">
            {detail.createdBy} · {date(detail.createdAt)}{detail.defaultSource ? ` · ${detail.defaultSource}` : ''}
          </span>
        </div>
        <div className="actions">
          <button type="button" className="btn ghost danger" onClick={removeImport}>{t('deleteImport')}</button>
          <button type="button" className="btn primary" disabled={busy || ready.length === 0} onClick={() => approve(ready.map((r) => r.id))}>
            {t('approveAllValid', { n: ready.length })}
          </button>
        </div>
      </div>
      <div className="notice info">{t('reviewIntro')}</div>
      {message && <div className={message.bad ? 'notice error' : 'notice info'}>{message.text}</div>}

      <div className="segmented wrap filter-tabs">
        {TABS.map((x) => (
          <button key={x.key} type="button" className={tab === x.key ? 'on' : ''} onClick={() => {
            setTab(x.key);
            setSelected([]);
          }}>
            {t(x.label)} <small>{num(rows.filter(x.match).length)}</small>
          </button>
        ))}
      </div>

      {selectable.length > 0 && (
        <div className="bulk-bar card">
          <label>
            <input
              type="checkbox"
              checked={selected.length > 0 && selected.length === selectable.length}
              onChange={(e) => setSelected(e.target.checked ? selectable.map((r) => r.id) : [])}
            />
            {t('selectedN', { n: selected.length })}
          </label>
          <div className="actions">
            <button type="button" className="btn ghost small danger" disabled={busy || !selected.length} onClick={() => reject(selected)}>
              {t('rejectSelected')}
            </button>
            <button type="button" className="btn primary small" disabled={busy || !selected.length} onClick={() => approve(selected)}>
              {t('approveSelected')}
            </button>
          </div>
        </div>
      )}

      {shown.length === 0 ? <p className="muted pad">{t('nothingHere')}</p> : (
        <ul className="import-rows">
          {shown.map((row) => (
            <ImportRowCard
              key={row.id}
              row={row}
              selected={selected.includes(row.id)}
              busy={busy}
              topicName={topicName}
              sourceById={sourceById}
              placeName={placeName}
              onToggle={() => toggle(row.id)}
              onApprove={() => approve([row.id])}
              onReject={() => reject([row.id])}
              onReopen={() => reopen([row.id])}
              onEdit={() => setEditing(row)}
            />
          ))}
        </ul>
      )}

      {editing && (
        <Modal title={t('editRow', { n: editing.rowNumber })} onClose={() => setEditing(null)} wide>
          <QuestionForm
            classes={classes}
            topics={topics}
            sources={sources}
            initial={editing.data}
            onCancel={() => setEditing(null)}
            onSave={async (input) => {
              await api.imports.updateRow(detail.id, editing.id, input);
              setEditing(null);
              reload();
            }}
          />
        </Modal>
      )}
    </section>
  );
}

function ImportRowCard({ row, selected, busy, topicName, sourceById, placeName, onToggle, onApprove, onReject, onReopen, onEdit }: {
  placeName: Map<string, string>;
  row: ImportRow;
  selected: boolean;
  busy: boolean;
  topicName: Map<number, string>;
  sourceById: Map<number, BankSource>;
  onToggle: () => void;
  onApprove: () => void;
  onReject: () => void;
  onReopen: () => void;
  onEdit: () => void;
}) {
  const { t, lang } = useI18n();
  const q = row.data;
  const tone = row.status !== 'pending' ? row.status : row.problems.length || isDuplicate(row) ? 'problem' : 'ready';
  // A warning only: the row can still be approved.
  const markup = row.status === 'pending' ? findMarkup([q.prompt, q.answer, q.explanation, ...(q.options ?? [])]) : [];

  return (
    <li className={`card import-row ${tone}`}>
      <div className="question-head">
        <div className="title-line">
          {row.status === 'pending' && <input type="checkbox" checked={selected} onChange={onToggle} aria-label={t('excelRow', { n: row.rowNumber })} />}
          <span className="q-number">{t('excelRow', { n: row.rowNumber })}</span>
          <span className={`badge type-${q.type}`}>{t(q.type === 'mcq' ? 'typeMcq' : 'typeWritten')}</span>
          <span className={`badge import-${row.status}`}>{t(`importStatus_${row.status}`)}</span>
        </div>
        <div className="actions">
          {row.status === 'pending' && (
            <>
              <button type="button" className="btn ghost small" disabled={busy} onClick={onEdit}>{t('edit')}</button>
              <button type="button" className="btn ghost small danger" disabled={busy} onClick={onReject}>{t('reject')}</button>
              <button type="button" className="btn primary small" disabled={busy || tone !== 'ready'} onClick={onApprove}>{t('approve')}</button>
            </>
          )}
          {row.status === 'rejected' && (
            <button type="button" className="btn ghost small" disabled={busy} onClick={onReopen}>{t('reopen')}</button>
          )}
          {row.status === 'approved' && row.questionId && (
            <a className="btn ghost small" href={`#/bank/questions/${row.questionId}`}>{t('viewQuestion', { n: row.questionId })}</a>
          )}
        </div>
      </div>

      {(row.problems.length > 0 || isDuplicate(row) || row.notes.length > 0 || markup.length > 0) && (
        <ul className="row-issues">
          {markup.length > 0 && (
            <li className="issue warn">{t('markupWarning')} <span className="mono">{markup.slice(0, 3).join('  ·  ')}</span></li>
          )}
          {row.problems.map((p) => <li key={p} className="issue bad">{t(`problem_${p}`)}</li>)}
          {row.duplicateOf !== null && (
            <li className="issue bad">
              {t('duplicateInBank')} · <a href={`#/bank/questions/${row.duplicateOf}`}>{t('viewQuestion', { n: row.duplicateOf })}</a>
            </li>
          )}
          {row.duplicateRow !== null && <li className="issue bad">{t('duplicateInFile', { n: row.duplicateRow })}</li>}
          {row.notes.map((n) => <li key={`${n.code}-${n.value}`} className="issue warn">{t(`note_${n.code}`, { v: n.value })}</li>)}
        </ul>
      )}

      <QuestionText className="prompt" text={q.prompt || '—'} />
      {q.type === 'mcq' ? (
        <ul className="options static compact">
          {(q.options ?? []).map((option, i) => (
            <li key={`${i}-${option}`} className={option === q.answer ? 'option right' : 'option'}>
              <span className="option-label">{OPTION_LABELS[lang][i] ?? i + 1}</span>
              <span className="option-text"><InlineText text={option} /></span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="answer-block"><strong>{t('answer')}</strong><p>{q.answer || '—'}</p></div>
      )}
      {q.explanation && (
        <div className="explanation"><strong>{t('explanation')}</strong><QuestionText text={q.explanation} /></div>
      )}
      <div className="row-meta muted small">
        <span>📚 {placementText(
          placeName.get(`class:${q.classId}`),
          q.subjectId ? placeName.get(`subject:${q.subjectId}`) : null,
          q.chapterId ? placeName.get(`chapter:${q.chapterId}`) : null,
        )}</span>
        {q.topicIds.length > 0 && <span>🏷️ {q.topicIds.map((id) => topicName.get(id) ?? `#${id}`).join(', ')}</span>}
        {q.sources.map((s) => {
          const source = sourceById.get(s.examOriginId);
          return <span key={s.examOriginId}>🏛️ {source ? sourceName(source) : `#${s.examOriginId}`} · {s.locator}</span>;
        })}
      </div>
    </li>
  );
}
