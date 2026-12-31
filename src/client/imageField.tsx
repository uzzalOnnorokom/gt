import { type TextareaHTMLAttributes, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from './api';
import { useI18n } from './i18n';
import { encodeImage, IMAGE_SIZES, imageLine, imagesIn, type ImageSize, mediaUrl } from './media';

// A text box for a question or concept text that can take pictures: "Add picture" picks a picture (a file, a copied
// image pasted, or dropped), lets you drag a box over the part to keep and choose its size, uploads that part and
// puts an ![…](img:KEY){size} line where the cursor was. The pictures in the text are listed under the box, where
// their size can be changed or they can be taken out; a picture taken out is deleted from the site too, unless a
// saved text still shows it (then it goes when that text is saved without it).

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
};

export function ImageTextArea({ value, onChange, ...rest }: Props) {
  const { t } = useI18n();
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const [adding, setAdding] = useState(false);
  const images = imagesIn(value);

  const insert = (line: string) => {
    const at = caret.current ?? value.length;
    const before = value.slice(0, at);
    const after = value.slice(at);
    // The picture gets a line of its own.
    const lead = before && !before.endsWith('\n') ? '\n' : '';
    const tail = after && !after.startsWith('\n') ? '\n' : '';
    onChange(`${before}${lead}${line}${tail}${after}`);
    caret.current = (before + lead + line + tail).length;
  };
  const replaceLine = (from: string, to: string) => {
    const next = value.replace(from, to);
    onChange(to ? next : next.replace(/\n{3,}/g, '\n\n').replace(/^\n+/, ''));
  };

  return (
    <div className="image-textarea">
      <textarea ref={area} {...rest} value={value}
        onChange={(e) => onChange(e.target.value)}
        onSelect={(e) => { caret.current = e.currentTarget.selectionStart; }} />
      <div className="image-textarea-tools">
        <button type="button" className="btn ghost small" onClick={() => setAdding(true)}>🖼 {t('imageAdd')}</button>
      </div>
      {images.length > 0 && (
        <ul className="image-textarea-list">
          {images.map((img) => (
            <li key={img.line}>
              <img src={mediaUrl(img.key)} alt={img.alt} />
              <select aria-label={t('imageSize')} value={img.size}
                onChange={(e) => replaceLine(img.line, imageLine(img.key, e.target.value as ImageSize, img.alt))}>
                {IMAGE_SIZES.map((s) => <option key={s} value={s}>{t(`imageSize_${s}`)}</option>)}
              </select>
              <button type="button" className="btn ghost small danger" aria-label={t('remove')}
                onClick={() => {
                  replaceLine(img.line, '');
                  // The same picture may stand twice in the text; only the last one out deletes it.
                  if (images.filter((x) => x.key === img.key).length === 1) api.bank.deleteMedia(img.key).catch(() => {});
                }}>✕</button>
            </li>
          ))}
        </ul>
      )}
      {/* In the page's body, not the form: Enter in the dialog must not submit the form around the text box. */}
      {adding && createPortal(<ImageAddDialog onClose={() => setAdding(false)} onAdded={(line) => { insert(line); setAdding(false); }} />, document.body)}
    </div>
  );
}

const MIN = 0.02;

function ImageAddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (line: string) => void }) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLCanvasElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Blob | null>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [size, setSize] = useState<ImageSize>('medium');
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  // A copied picture pasted while the dialog is open is the one to use.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const item = [...(event.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
      const pasted = item?.getAsFile();
      if (pasted) {
        event.preventDefault();
        setFile(pasted);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  useEffect(() => {
    if (!file) return;
    let live = true;
    setBox(null);
    createImageBitmap(file).then((bitmap) => {
      if (!live || !canvas.current) return;
      const full = document.createElement('canvas');
      full.width = bitmap.width;
      full.height = bitmap.height;
      full.getContext('2d')!.drawImage(bitmap, 0, 0);
      bitmap.close();
      source.current = full;
      const scale = Math.min(1, 1200 / full.width);
      canvas.current.width = Math.round(full.width * scale);
      canvas.current.height = Math.round(full.height * scale);
      canvas.current.getContext('2d')!.drawImage(full, 0, 0, canvas.current.width, canvas.current.height);
    }).catch(() => setError(t('imageUnreadable')));
    return () => {
      live = false;
    };
  }, [file]);

  const pasteButton = async () => {
    setError(null);
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((x) => x.startsWith('image/'));
        if (type) return setFile(await item.getType(type));
      }
      setError(t('ocrPasteNone'));
    } catch {
      setError(t('ocrPasteBlocked'));
    }
  };

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  const add = async () => {
    if (!source.current) return;
    setBusy(true);
    setError(null);
    try {
      const { blob, width, height } = await encodeImage(source.current, box);
      const { key } = await api.bank.uploadMedia(blob, width, height);
      onAdded(imageLine(key, size, alt));
    } catch {
      setError(t('imageUploadFailed'));
      setBusy(false);
    }
  };

  const pct = (v: number) => `${v * 100}%`;
  return (
    <div className="modal-backdrop ocr-editor-backdrop" role="dialog" aria-modal="true" aria-label={t('imageAdd')}>
      <div className="ocr-editor card image-dialog">
        <div className="ocr-editor-head">
          <strong>{t('imageAdd')}</strong>
          <span className="muted small">{file ? t('imageCropHint') : t('imagePickHint')}</span>
        </div>
        {!file ? (
          <div className="ocr-drop" onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f) setFile(f); }}>
            <button type="button" className="btn" onClick={() => fileInput.current?.click()}>+ {t('imageChoose')}</button>
            <button type="button" className="btn ghost" onClick={pasteButton}>📋 {t('ocrPaste')}</button>
            <span className="muted small">{t('imageDropHint')}</span>
            <input ref={fileInput} type="file" accept="image/*" hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; }} />
          </div>
        ) : (
          <div className="ocr-editor-stage">
            <div className="ocr-editor-frame">
              <canvas ref={canvas}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = at(e); setBox(null); }}
                onPointerMove={(e) => {
                  if (!drag.current) return;
                  const p = at(e);
                  const s = drag.current;
                  setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
                }}
                onPointerUp={() => { drag.current = null; setBox((b) => (b && b.w > MIN && b.h > MIN ? b : null)); }}
                onPointerCancel={() => { drag.current = null; }} />
              {box && <div className="ocr-crop" style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h) }} />}
            </div>
          </div>
        )}
        {file && (
          <div className="image-dialog-options">
            {/* A div, not a label: a label around buttons would press the first one when its text is clicked. */}
            <div className="field image-size">
              <span>{t('imageSize')}</span>
              <div className="segmented wrap">
                {IMAGE_SIZES.map((s) => (
                  <button key={s} type="button" className={size === s ? 'on' : ''} onClick={() => setSize(s)}>{t(`imageSize_${s}`)}</button>
                ))}
              </div>
            </div>
            <label className="field image-alt">
              <span>{t('imageAlt')}</span>
              <input type="text" maxLength={120} value={alt} placeholder={t('imageAltHint')} onChange={(e) => setAlt(e.target.value)} />
            </label>
          </div>
        )}
        {error && <div className="notice error small">{error}</div>}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose}>{t('cancel')}</button>
          {file && <button type="button" className="btn ghost" onClick={() => { setFile(null); setBox(null); }}>{t('imageOther')}</button>}
          {box && <button type="button" className="btn ghost" onClick={() => setBox(null)}>{t('ocrWholePhoto')}</button>}
          <button type="button" className="btn primary" disabled={!file || busy} onClick={add}>
            {busy ? t('imageUploading') : box ? t('imageAddPart') : t('imageAddWhole')}
          </button>
        </div>
      </div>
    </div>
  );
}
