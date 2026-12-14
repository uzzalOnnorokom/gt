import { useState, type FormEvent } from 'react';
import type { ClassNode } from '../../../shared/types';
import { api, ApiError, type PlacementLevel } from '../../api';
import { Modal } from '../../components';
import { useConfirm } from '../../confirm';
import { useI18n } from '../../i18n';

/** What the name dialog does: add a class, subject or chapter, or rename one. */
export type NameDialogState =
  | { mode: 'create'; level: 'classes' }
  | { mode: 'create'; level: 'subjects'; classId: number | null }
  | { mode: 'create'; level: 'chapters' | 'subject-topics'; subjectId: number }
  | { mode: 'rename'; level: PlacementLevel; id: number; name: string };

export function NameDialog({ dialog, classes, onClose, onSaved }: {
  dialog: NameDialogState;
  // Needed to pick the class of a new subject.
  classes?: ClassNode[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(dialog.mode === 'rename' ? dialog.name : '');
  const [classId, setClassId] = useState<number | null>(
    dialog.mode === 'create' && dialog.level === 'subjects' ? dialog.classId ?? classes?.[0]?.id ?? null : null,
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const nouns = { classes: 'className', subjects: 'subjectName', chapters: 'chapterName', 'subject-topics': 'subjectTopicName' } as const;
  const noun = t(nouns[dialog.level]);
  const pickClass = dialog.mode === 'create' && dialog.level === 'subjects';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      if (dialog.mode === 'rename') await api.bank.renameNode(dialog.level, dialog.id, name);
      else if (dialog.level === 'classes') await api.bank.createClass(name);
      else if (dialog.level === 'subjects') await api.bank.createSubject(classId!, name);
      else if (dialog.level === 'subject-topics') await api.bank.createSubjectTopic(dialog.subjectId, name);
      else await api.bank.createChapter(dialog.subjectId, name);
      onSaved();
    } catch (e) {
      setMessage(e instanceof ApiError && e.code === 'duplicate' ? t('duplicateName') : t('invalidForm'));
      setSaving(false);
    }
  };

  return (
    <Modal title={`${dialog.mode === 'rename' ? t('edit') : t('add')}: ${noun}`} onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        {pickClass && (
          <label className="field">
            <span>{t('className')}</span>
            <select required value={classId ?? ''} onChange={(e) => setClassId(Number(e.target.value) || null)}>
              <option value="" disabled>{t('chooseClass')}</option>
              {classes?.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          </label>
        )}
        <label className="field">
          <span>{t('name')}</span>
          <input type="text" required maxLength={120} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className="btn primary" disabled={saving || (pickClass && !classId)}>
            {saving ? t('saving') : t('save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Asks, deletes, and returns null on success or the message explaining why it was refused. */
export function useDeleteNode() {
  const { t } = useI18n();
  const ask = useConfirm();
  return async (level: PlacementLevel, id: number, name: string): Promise<string | null | 'cancelled'> => {
    const message = t(level === 'subject-topics' ? 'deleteSubjectTopicConfirm' : 'deleteNodeConfirm', { name });
    if (!await ask({ message, tone: 'danger' })) return 'cancelled';
    try {
      await api.bank.deleteNode(level, id);
      return null;
    } catch (e) {
      if (!(e instanceof ApiError)) return t('genericError');
      const n = Number(e.body.count);
      if (e.code === 'has_children') return t(level === 'classes' ? 'classHasSubjects' : 'subjectHasChapters', { n });
      if (e.code === 'has_questions') return t('nodeHasQuestions', { n });
      if (e.code === 'has_concepts') return t('nodeHasConcepts', { n });
      if (e.code === 'in_use') return t('nodeInUse', { n });
      return t('genericError');
    }
  };
}
