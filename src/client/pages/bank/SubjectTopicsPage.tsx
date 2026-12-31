import { useState, type FormEvent } from 'react';
import type { ClassNode } from '../../../shared/types';
import { api, ApiError } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal, PageSizeBox, Pagination, usePagedList } from '../../components';
import { useI18n } from '../../i18n';
import { href, navigate } from '../../router';
import { NameDialog, useDeleteNode, type NameDialogState } from './placementShared';

/** Every subject's topics in one list, narrowed by ?class= and ?subject=. */
export function SubjectTopicsPage({ query, canEdit }: { query: URLSearchParams; canEdit: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<NameDialogState | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const deleteNode = useDeleteNode();

  const classId = Number(query.get('class')) || null;
  const subjectId = Number(query.get('subject')) || null;
  const q = search.trim().toLowerCase();
  const shownClasses = (classes ?? []).filter((k) => !classId || k.id === classId);
  const subjects = shownClasses.flatMap((k) => k.subjects.map((s) => ({ ...s, classId: k.id, className: k.name })));
  const topics = subjects
    .filter((s) => !subjectId || s.id === subjectId)
    .flatMap((s) => s.topics.map((x) => ({ ...x, subjectId: s.id, subjectName: s.name, classId: s.classId, className: s.className })))
    .filter((x) => !q || x.name.toLowerCase().includes(q));
  const paged = usePagedList(topics, `${classId}|${subjectId}|${q}`);

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;

  const remove = async (id: number, name: string) => {
    const result = await deleteNode('subject-topics', id, name);
    if (result === 'cancelled') return;
    setMessage(result);
    if (result === null) reload();
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{t('subjectTopics')}</h1>
          <span className="muted small">{num(topics.length)}</span>
        </div>
        {canEdit && <button type="button" className="btn primary" onClick={() => setCreating(true)}>+ {t('newSubjectTopic')}</button>}
      </div>
      {message && <div className="notice error">{message}</div>}

      <div className="toolbar filters">
        <input type="search" placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={classId ?? ''} onChange={(e) => navigate('/bank/subject-topics', { class: e.target.value })}>
          <option value="">{t('allClasses')}</option>
          {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <select value={subjectId ?? ''}
          onChange={(e) => navigate('/bank/subject-topics', { class: query.get('class'), subject: e.target.value })}>
          <option value="">{t('allSubjects')}</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{classId ? s.name : `${s.className} › ${s.name}`}</option>)}
        </select>
        <PageSizeBox value={paged.pageSize} onChange={paged.setPageSize} />
      </div>

      {topics.length === 0 ? <div className="empty"><p>{t('noTopicsFound')}</p></div> : (
        <>
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('subjectTopicName')}</th>
                  <th>{t('subjectName')}</th>
                  <th className="num">{t('colQuestions')}</th>
                  <th className="num">{t('colMcq')}</th>
                  {canEdit && <th aria-label="actions" />}
                </tr>
              </thead>
              <tbody>
                {paged.pageItems.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <a className="row-title"
                        href={href('/bank/questions', { class: x.classId, subject: x.subjectId, stopic: x.id })}>{x.name}</a>
                    </td>
                    <td className="muted small">
                      <a href={`#/bank/subjects/${x.subjectId}`}>{x.subjectName}</a>
                      {!classId && <> · {x.className}</>}
                    </td>
                    <td className="num">{num(x.questionCount)}</td>
                    <td className="num">{num(x.mcqCount)}</td>
                    {canEdit && (
                      <td className="row-actions">
                        <button type="button" className="btn ghost small"
                          onClick={() => setDialog({ mode: 'rename', level: 'subject-topics', id: x.id, name: x.name })}>{t('edit')}</button>
                        <button type="button" className="btn ghost small danger" onClick={() => remove(x.id, x.name)}>{t('delete')}</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={paged.page} pageSize={paged.pageSize} total={topics.length} onPage={paged.setPage} />
        </>
      )}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={() => {
        setDialog(null);
        reload();
      }} />}
      {creating && (
        <NewSubjectChildDialog
          level="subject-topics"
          classes={classes}
          startClassId={classId}
          startSubjectId={subjectId}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            reload();
          }}
        />
      )}
    </section>
  );
}

/** Adds a topic or a chapter: pick the class, then one of its subjects, then name it. Used by the Chapter page too. */
export function NewSubjectChildDialog({ level, classes, startClassId, startSubjectId, onClose, onSaved }: {
  level: 'subject-topics' | 'chapters';
  classes: ClassNode[];
  startClassId: number | null;
  startSubjectId: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const startClass = startClassId
    ?? classes.find((k) => k.subjects.some((s) => s.id === startSubjectId))?.id
    ?? classes.find((k) => k.subjects.length > 0)?.id
    ?? null;
  const [classId, setClassId] = useState<number | null>(startClass);
  const subjects = classes.find((k) => k.id === classId)?.subjects ?? [];
  const [subjectId, setSubjectId] = useState<number | null>(
    subjects.some((s) => s.id === startSubjectId) ? startSubjectId : subjects[0]?.id ?? null,
  );
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!subjectId) return;
    setSaving(true);
    setMessage(null);
    try {
      if (level === 'chapters') await api.bank.createChapter(subjectId, name);
      else await api.bank.createSubjectTopic(subjectId, name);
      onSaved();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('duplicateName') : t('invalidForm'));
      setSaving(false);
    }
  };

  return (
    <Modal title={t(level === 'chapters' ? 'newChapter' : 'newSubjectTopic')} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label className="field">
          <span>{t('className')}</span>
          <select required value={classId ?? ''} onChange={(e) => {
            const id = Number(e.target.value) || null;
            setClassId(id);
            setSubjectId(classes.find((k) => k.id === id)?.subjects[0]?.id ?? null);
          }}>
            <option value="" disabled>{t('chooseClass')}</option>
            {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('subjectName')}</span>
          <select required value={subjectId ?? ''} onChange={(e) => setSubjectId(Number(e.target.value) || null)}>
            <option value="" disabled>{t('chooseSubject')}</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {classId && subjects.length === 0 && <small className="muted">{t('classHasNoSubjects')}</small>}
        </label>
        <label className="field">
          <span>{t('name')}</span>
          <input type="text" required maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          <small className="muted">{t(level === 'chapters' ? 'chapterNameHint' : 'topicNameHint')}</small>
        </label>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving || !subjectId}>{saving ? t('saving') : t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}
