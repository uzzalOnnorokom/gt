import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components';
import { useI18n } from '../i18n';

type Target = 'attempt' | 'exam';

/**
 * Admin only: permanently delete one attempt, or the whole exam with every attempt at it.
 * Nothing is kept, so the exam leaves history, reports and attempt limits.
 * examAttemptCount is how many attempts the exam has, when known.
 */
export function DeleteAttemptDialog({ attemptId, examId, examTitle, examAttemptCount, onClose, onDeleted }: {
  attemptId: number;
  examId: number;
  examTitle: string;
  examAttemptCount?: number;
  onClose: () => void;
  onDeleted: (target: Target) => void;
}) {
  const { t, num } = useI18n();
  const [target, setTarget] = useState<Target>('attempt');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (target === 'attempt') await api.admin.deleteAttempt(attemptId);
      else await api.admin.deleteExam(examId);
      onDeleted(target);
    } catch {
      setMessage(t('genericError'));
      setBusy(false);
    }
  };

  return (
    <Modal title={t('hardDeleteTitle')} onClose={onClose}>
      <div className="modal-form">
        <p className="muted small">{t('hardDeleteHint', { title: examTitle })}</p>
        <div className="delete-choices" role="radiogroup">
          <label className={target === 'attempt' ? 'delete-choice on' : 'delete-choice'}>
            <input type="radio" name="delete-target" checked={target === 'attempt'} onChange={() => setTarget('attempt')} />
            <span>
              <strong>{t('deleteThisAttempt')}</strong>
              <small className="muted">{t('deleteThisAttemptHint')}</small>
            </span>
          </label>
          <label className={target === 'exam' ? 'delete-choice on' : 'delete-choice'}>
            <input type="radio" name="delete-target" checked={target === 'exam'} onChange={() => setTarget('exam')} />
            <span>
              <strong>{t('deleteWholeExam')}</strong>
              <small className="muted">
                {examAttemptCount === undefined
                  ? t('deleteWholeExamHint')
                  : t('deleteWholeExamHintN', { n: num(examAttemptCount) })}
              </small>
            </span>
          </label>
        </div>
        <div className="notice error">{t('cannotUndo')}</div>
        {message && <div className="notice error">{message}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          <button type="button" className="btn danger-solid" disabled={busy} onClick={remove}>
            {busy ? t('saving') : t(target === 'attempt' ? 'deleteThisAttempt' : 'deleteWholeExam')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
