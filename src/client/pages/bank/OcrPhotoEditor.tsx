import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Crop, turned } from '../../ocr/engine';

// Picks the part of a photo to read: drag a box over the (turned) photo with the mouse or a finger.
// Without a box the whole photo is read.

const MIN = 0.02;

export function OcrPhotoEditor({ file, rotate, crop, onDone, onCancel }: {
  file: Blob;
  rotate: 0 | 90 | 180 | 270;
  crop: Crop | null;
  onDone: (crop: Crop | null, preview: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLCanvasElement | null>(null);
  const [box, setBox] = useState<Crop | null>(crop);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let live = true;
    turned(file, rotate).then((c) => {
      if (!live || !canvas.current) return;
      source.current = c;
      // Drawn at most 1400 px wide; the box is kept as fractions, so the size shown does not matter.
      const scale = Math.min(1, 1400 / c.width);
      canvas.current.width = Math.round(c.width * scale);
      canvas.current.height = Math.round(c.height * scale);
      canvas.current.getContext('2d')!.drawImage(c, 0, 0, canvas.current.width, canvas.current.height);
    });
    return () => {
      live = false;
    };
  }, [file, rotate]);

  // Escape closes without changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = at(e);
    setBox(null);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const p = at(e);
    const s = drag.current;
    setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
  };
  const up = () => {
    drag.current = null;
    setBox((b) => (b && b.w > MIN && b.h > MIN ? b : null));
  };

  const done = () => {
    const c = source.current;
    if (!box || !c) return onDone(null, null);
    // A small picture of the part, for the photo's thumbnail.
    const w = box.w * c.width;
    const h = box.h * c.height;
    const scale = Math.min(1, 400 / Math.max(w, h));
    const thumb = document.createElement('canvas');
    thumb.width = Math.max(1, Math.round(w * scale));
    thumb.height = Math.max(1, Math.round(h * scale));
    thumb.getContext('2d')!.drawImage(c, box.x * c.width, box.y * c.height, w, h, 0, 0, thumb.width, thumb.height);
    onDone(box, thumb.toDataURL('image/jpeg', 0.8));
  };

  const pct = (v: number) => `${v * 100}%`;
  return (
    <div className="modal-backdrop ocr-editor-backdrop" role="dialog" aria-modal="true" aria-label={t('ocrSelectPart')}>
      <div className="ocr-editor card">
        <div className="ocr-editor-head">
          <strong>{t('ocrSelectPart')}</strong>
          <span className="muted small">{t('ocrSelectHint')}</span>
        </div>
        <div className="ocr-editor-stage">
          <div className="ocr-editor-frame">
            <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            {box && (
              <div className="ocr-crop" style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) }} />
            )}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="btn ghost" disabled={!box} onClick={() => setBox(null)}>{t('ocrWholePhoto')}</button>
          <button type="button" className="btn primary" onClick={done}>{box ? t('ocrUsePart') : t('ocrUseWhole')}</button>
        </div>
      </div>
    </div>
  );
}
