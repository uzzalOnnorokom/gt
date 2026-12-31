import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { prepare, type PrepareOptions } from '../../ocr/engine';

// The photo as Tesseract will get it: inside its corners and pulled flat, straightened, upscaled and, with Enhance,
// black text on white. Enhance can be turned on and off here to see which reads cleaner.

export function OcrPreview({ file, options, onEnhance, onClose }: {
  file: Blob;
  options: PrepareOptions;
  onEnhance: (enhance: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    prepare(file, options).then((canvas) => canvas.toBlob((blob) => {
      if (!live || !blob) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }, 'image/png'), () => live && setFailed(true));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file, options.rotate, options.enhance, options.corners]);

  // Escape closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop ocr-editor-backdrop" role="dialog" aria-modal="true" aria-label={t('ocrPreviewTitle')}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ocr-editor card">
        <div className="ocr-editor-head">
          <strong>{t('ocrPreviewTitle')}</strong>
          <span className="muted small">{t('ocrPreviewHint')}</span>
        </div>
        <div className="ocr-editor-stage ocr-preview-stage">
          {failed ? <div className="notice error">{t('genericError')}</div>
            : url ? <img src={url} alt={t('ocrPreviewTitle')} className="ocr-preview-image" />
            : <p className="muted">{t('ocrPreviewMaking')}</p>}
        </div>
        <div className="actions">
          <label className="check">
            <input type="checkbox" checked={options.enhance} onChange={() => onEnhance(!options.enhance)} />
            {t('ocrEnhance')}
          </label>
          <span className="spacer" />
          <button type="button" className="btn primary" onClick={onClose}>{t('close')}</button>
        </div>
      </div>
    </div>
  );
}
