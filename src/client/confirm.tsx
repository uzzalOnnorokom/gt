import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from './i18n';

/** What the dialog asks. tone 'danger' marks a delete or archive; 'notice' shows only an OK button. */
export type ConfirmRequest = {
  message: string;
  title?: string;
  confirmLabel?: string;
  tone?: 'danger' | 'default' | 'notice';
};

type Ask = (request: ConfirmRequest | string) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

/**
 * The site's own confirm dialog, in place of the browser's confirm() and alert().
 * useConfirm() returns ask(), which resolves true on confirm and false on cancel.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<(ConfirmRequest & { resolve: (ok: boolean) => void }) | null>(null);

  const ask = useCallback<Ask>((request) => new Promise((resolve) => {
    setOpen({ ...(typeof request === 'string' ? { message: request } : request), resolve });
  }), []);

  const finish = (ok: boolean) => {
    open?.resolve(ok);
    setOpen(null);
  };

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {open && <ConfirmDialog request={open} onFinish={finish} />}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ask = useContext(ConfirmContext);
  if (!ask) throw new Error('useConfirm needs a ConfirmProvider');
  return ask;
}

function ConfirmDialog({ request, onFinish }: { request: ConfirmRequest; onFinish: (ok: boolean) => void }) {
  const { t } = useI18n();
  const tone = request.tone ?? 'default';
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onFinish(tone === 'notice');
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onFinish, tone]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onFinish(tone === 'notice')}>
      <div className={`modal confirm-dialog card ${tone}`} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title"
        aria-describedby="confirm-message">
        <div className="confirm-icon" aria-hidden="true">{tone === 'danger' ? '!' : tone === 'notice' ? 'i' : '?'}</div>
        <h2 id="confirm-title">{request.title ?? t(tone === 'danger' ? 'confirmDangerTitle' : tone === 'notice' ? 'noticeTitle' : 'confirmTitle')}</h2>
        <p id="confirm-message">{request.message}</p>
        <div className="modal-actions">
          {tone !== 'notice' && <button type="button" className="btn ghost" onClick={() => onFinish(false)}>{t('cancel')}</button>}
          <button ref={confirmRef} type="button" className={tone === 'danger' ? 'btn danger-solid' : 'btn primary'}
            onClick={() => onFinish(true)}>
            {request.confirmLabel ?? t(tone === 'notice' ? 'ok' : tone === 'danger' ? 'delete' : 'confirmYes')}
          </button>
        </div>
      </div>
    </div>
  );
}
