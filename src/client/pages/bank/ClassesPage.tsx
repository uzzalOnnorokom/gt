import { useState, type FormEvent } from 'react';
import type { ClassNode } from '../../../shared/types';
import { api, ApiError, type PlacementLevel } from '../../api';
import { LoadError, Loading, useLoad } from '../../common';
import { Modal } from '../../components';
import { useI18n } from '../../i18n';
import { href } from '../../router';

/** What the name dialog will do: add a node under a parent, or rename an existing one. */
type Dialog =
  | { mode: 'create'; level: PlacementLevel; parentId: number | null }
  | { mode: 'rename'; level: PlacementLevel; id: number; name: string };

export function ClassesPage({ isAdmin }: { isAdmin: boolean }) {
  const { t, num } = useI18n();
  const { data: classes, error, reload } = useLoad(api.bank.classes);
  const [open, setOpen] = useState<number[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (error) return <LoadError onRetry={reload} />;
  if (!classes) return <Loading />;

  const toggle = (subjectId: number) =>
    setOpen(open.includes(subjectId) ? open.filter((x) => x !== subjectId) : [...open, subjectId]);

  const remove = async (level: PlacementLevel, id: number, name: string) => {
    if (!confirm(t('deleteNodeConfirm', { name }))) return;
    setMessage(null);
    try {
      await api.bank.deleteNode(level, id);
      reload();
    } catch (e) {
      const n = e instanceof ApiError ? Number(e.body.count) : 0;
      setMessage(e instanceof ApiError && e.code === 'has_children' ? t('nodeHasChildren', { n })
        : e instanceof ApiError && e.code === 'has_questions' ? t('nodeHasQuestions', { n })
          : e instanceof ApiError && e.code === 'in_use' ? t('nodeInUse', { n })
            : t('genericError'));
    }
  };

  const counts = (node: { questionCount: number; mcqCount: number }) => (
    <span className="muted small nowrap">{t('questionsN', { n: node.questionCount })} · MCQ {num(node.mcqCount)}</span>
  );
  const actions = (level: PlacementLevel, id: number, name: string, addLevel?: PlacementLevel) => isAdmin && (
    <span className="tree-actions">
      {addLevel && (
        <button type="button" className="btn ghost small" onClick={() => setDialog({ mode: 'create', level: addLevel, parentId: id })}>
          + {t(addLevel === 'subjects' ? 'subjectName' : 'chapterName')}
        </button>
      )}
      <button type="button" className="btn ghost small" onClick={() => setDialog({ mode: 'rename', level, id, name })}>{t('edit')}</button>
      <button type="button" className="btn ghost small danger" onClick={() => remove(level, id, name)}>{t('delete')}</button>
    </span>
  );

  return (
    <section className="classes">
      <div className="page-head">
        <div>
          <h1>{t('navClasses')}</h1>
          <p className="muted">{t('classesIntro')}</p>
        </div>
        {isAdmin && (
          <button type="button" className="btn primary" onClick={() => setDialog({ mode: 'create', level: 'classes', parentId: null })}>
            + {t('newClass')}
          </button>
        )}
      </div>
      {message && <div className="notice error">{message}</div>}
      {classes.length === 0 && <div className="empty"><p>{t('noClasses')}</p></div>}

      {classes.map((k: ClassNode) => (
        <article key={k.id} className="card class-card">
          <div className="tree-row class-row">
            <a className="tree-name" href={href('/bank/questions', { class: k.id })}>📚 {k.name}</a>
            {counts(k)}
            {actions('classes', k.id, k.name, 'subjects')}
          </div>
          {k.subjects.length === 0 ? <p className="muted small tree-empty">{t('noSubjects')}</p> : (
            <ul className="tree">
              {k.subjects.map((s) => (
                <li key={s.id}>
                  <div className="tree-row">
                    <button type="button" className="tree-toggle" aria-expanded={open.includes(s.id)} onClick={() => toggle(s.id)}
                      disabled={s.chapters.length === 0}>
                      {s.chapters.length ? (open.includes(s.id) ? '▾' : '▸') : '•'}
                    </button>
                    <a className="tree-name" href={href('/bank/questions', { class: k.id, subject: s.id })}>{s.name}</a>
                    {s.chapters.length > 0 && <span className="chip">{t('chaptersN', { n: s.chapters.length })}</span>}
                    {counts(s)}
                    {actions('subjects', s.id, s.name, 'chapters')}
                  </div>
                  {open.includes(s.id) && (
                    <ul className="tree chapters">
                      {s.chapters.map((h) => (
                        <li key={h.id} className="tree-row">
                          <a className="tree-name" href={href('/bank/questions', { class: k.id, subject: s.id, chapter: h.id })}>{h.name}</a>
                          {counts(h)}
                          {actions('chapters', h.id, h.name)}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </article>
      ))}

      {dialog && <NameDialog dialog={dialog} onClose={() => setDialog(null)} onSaved={(subjectId) => {
        setDialog(null);
        // Show the new chapter right away by opening its subject.
        if (subjectId && !open.includes(subjectId)) setOpen([...open, subjectId]);
        reload();
      }} />}
    </section>
  );
}

function NameDialog({ dialog, onClose, onSaved }: {
  dialog: Dialog;
  onClose: () => void;
  onSaved: (openSubjectId?: number) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(dialog.mode === 'rename' ? dialog.name : '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const noun = t(dialog.level === 'classes' ? 'className' : dialog.level === 'subjects' ? 'subjectName' : 'chapterName');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      if (dialog.mode === 'rename') await api.bank.renameNode(dialog.level, dialog.id, name);
      else if (dialog.level === 'classes') await api.bank.createClass(name);
      else if (dialog.level === 'subjects') await api.bank.createSubject(dialog.parentId!, name);
      else await api.bank.createChapter(dialog.parentId!, name);
      onSaved(dialog.mode === 'create' && dialog.level === 'chapters' ? dialog.parentId! : undefined);
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('duplicateName') : t('invalidForm'));
      setSaving(false);
    }
  };

  return (
    <Modal title={`${dialog.mode === 'rename' ? t('edit') : t('add')}: ${noun}`} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <label className="field">
          <span>{t('name')}</span>
          <input type="text" required maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? t('saving') : t('save')}</button>
        </div>
      </form>
    </Modal>
  );
}
