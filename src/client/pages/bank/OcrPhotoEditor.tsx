import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { findCorners, type Point, type Quad, turned, warp, wholePhoto } from '../../ocr/engine';

// Picks the part of a photo to read, as a document scanner app does: four corners to drag onto the paper's corners
// (found by themselves when the editor opens), and the part inside is pulled out flat and straight. Dragging across
// the photo away from the corners draws a box instead, for one question of a page; its corners can then be moved.

const MIN = 0.02;
const HANDLE_REACH = 0.04;

export function OcrPhotoEditor({ file, rotate, corners, onDone, onCancel }: {
  file: Blob;
  rotate: 0 | 90 | 180 | 270;
  corners: Quad | null;
  onDone: (corners: Quad | null, preview: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLCanvasElement | null>(null);
  const [quad, setQuad] = useState<Quad | null>(corners);
  // Which corner is being moved, or where a new box started.
  const drag = useRef<{ corner: number } | { start: Point } | null>(null);

  useEffect(() => {
    let live = true;
    turned(file, rotate).then((c) => {
      if (!live || !canvas.current) return;
      source.current = c;
      // Drawn at most 1400 px wide; the corners are kept as fractions, so the size shown does not matter.
      const scale = Math.min(1, 1400 / c.width);
      canvas.current.width = Math.round(c.width * scale);
      canvas.current.height = Math.round(c.height * scale);
      canvas.current.getContext('2d')!.drawImage(c, 0, 0, canvas.current.width, canvas.current.height);
      // Opened for the first time: start from the paper's edges as found.
      if (!corners) setQuad(findCorners(c));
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

  const at = (e: React.PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    const r = canvas.current!.getBoundingClientRect();
    // A press near a corner moves it (measured in screen pixels, so it works the same on any photo).
    const near = quad?.map((q, i) => ({ i, d: Math.hypot((q.x - p.x) * r.width, (q.y - p.y) * r.height) }))
      .sort((a, b) => a.d - b.d)[0];
    drag.current = near && near.d < Math.max(28, HANDLE_REACH * r.width) ? { corner: near.i } : { start: p };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    if ('corner' in d) {
      setQuad((q) => (q ? (q.map((c, i) => (i === d.corner ? p : c)) as Quad) : q));
    } else {
      const s = d.start;
      const x0 = Math.min(s.x, p.x);
      const x1 = Math.max(s.x, p.x);
      const y0 = Math.min(s.y, p.y);
      const y1 = Math.max(s.y, p.y);
      if (x1 - x0 > MIN && y1 - y0 > MIN) setQuad([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
    }
  };
  const up = () => {
    drag.current = null;
  };

  const isWhole = (q: Quad) => q.every((c, i) => Math.hypot(c.x - wholePhoto()[i].x, c.y - wholePhoto()[i].y) < 0.005);
  const done = () => {
    const c = source.current;
    if (!quad || !c || isWhole(quad)) return onDone(null, null);
    // A small picture of the straightened part, for the photo's thumbnail.
    const flat = warp(c, quad);
    const scale = Math.min(1, 400 / Math.max(flat.width, flat.height));
    const thumb = document.createElement('canvas');
    thumb.width = Math.max(1, Math.round(flat.width * scale));
    thumb.height = Math.max(1, Math.round(flat.height * scale));
    thumb.getContext('2d')!.drawImage(flat, 0, 0, thumb.width, thumb.height);
    onDone(quad, thumb.toDataURL('image/jpeg', 0.8));
  };

  return (
    <div className="modal-backdrop ocr-editor-backdrop" role="dialog" aria-modal="true" aria-label={t('ocrSelectPart')}>
      <div className="ocr-editor card">
        <div className="ocr-editor-head">
          <strong>{t('ocrSelectPart')}</strong>
          <span className="muted small">{t('ocrCornersHint')}</span>
        </div>
        <div className="ocr-editor-stage">
          <div className="ocr-editor-frame">
            <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
            {quad && (
              <svg className="ocr-quad" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {/* The photo outside the corners is dimmed: the whole frame, with the corners' shape cut out. */}
                <path fillRule="evenodd" className="ocr-quad-shade"
                  d={`M0 0H100V100H0Z M${quad.map((q) => `${q.x * 100} ${q.y * 100}`).join(' L')}Z`} />
                <polygon className="ocr-quad-edge" points={quad.map((q) => `${q.x * 100},${q.y * 100}`).join(' ')} />
              </svg>
            )}
            {quad?.map((q, i) => (
              <span key={i} className="ocr-quad-handle" style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%` }} />
            ))}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="btn ghost" onClick={() => source.current && setQuad(findCorners(source.current))}>
            {t('ocrFindPage')}
          </button>
          <button type="button" className="btn ghost" onClick={() => setQuad(wholePhoto())}>{t('ocrWholePhoto')}</button>
          <button type="button" className="btn primary" onClick={done}>{t('ocrUseCorners')}</button>
        </div>
      </div>
    </div>
  );
}
