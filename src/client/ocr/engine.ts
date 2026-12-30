import { createWorker, type Worker } from 'tesseract.js';
import { cleanBangla } from './clean';

// Tesseract in the browser (tesseract.js), with the same tessdata_best ben + eng the desktop Bangla OCR app uses.
// The worker, core and language data are served by the site from /ocr (see ocrAssets in vite.config.ts).

/** One word with its box on the prepared image. */
export type OcrWord = { text: string; x0: number; x1: number; y0: number; y1: number; conf: number };
/** One row of text across the page: words whose middles share a height, left to right. */
export type OcrRow = { text: string; words: OcrWord[] };
export type OcrPage = { rows: OcrRow[]; width: number; text: string };

// Raise when ocr-data/tessdata changes, so browsers do not keep the old data they cached.
const DATA_VERSION = 'tessdata-best-1';

/** The languages to read: Bangla and English, or English alone (English papers read better without Bangla). */
export type OcrLangs = 'ben+eng' | 'eng';

const workers = new Map<OcrLangs, Promise<Worker>>();
let report: (progress: number, status: string) => void = () => {};

function getWorker(langs: OcrLangs) {
  const known = workers.get(langs);
  if (known) return known;
  const worker = createWorker(langs.split('+'), 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core',
    langPath: '/ocr/tessdata',
    gzip: false,
    cachePath: DATA_VERSION,
    logger: (m) => report(m.progress, m.status),
  }).then(async (w) => {
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  }).catch((error) => {
    workers.delete(langs);
    throw error;
  });
  workers.set(langs, worker);
  return worker;
}

/** A part of the (turned) photo, as fractions of its width and height. */
export type Crop = { x: number; y: number; w: number; h: number };
export type PrepareOptions = { rotate: 0 | 90 | 180 | 270; enhance: boolean; crop?: Crop | null };

/** The photo turned, at full size: what the crop is drawn on and taken from. */
export async function turned(file: Blob, rotate: PrepareOptions['rotate']): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const sideways = rotate === 90 || rotate === 270;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? bitmap.height : bitmap.width;
  canvas.height = sideways ? bitmap.width : bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotate * Math.PI) / 180);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  return canvas;
}

/**
 * Grey, turned, upscaled when small, and with a white margin (tight crops make Tesseract misread words), as in
 * ocr.py. Enhance stretches the greys so paper goes white and ink black, for photos taken in poor light.
 */
export async function prepare(file: Blob, { rotate, enhance, crop }: PrepareOptions): Promise<HTMLCanvasElement> {
  const source = await turned(file, rotate);
  // Only the chosen part, when there is one; a small part is upscaled like a small photo.
  const sx = crop ? Math.round(crop.x * source.width) : 0;
  const sy = crop ? Math.round(crop.y * source.height) : 0;
  const w0 = crop ? Math.max(1, Math.round(crop.w * source.width)) : source.width;
  const h0 = crop ? Math.max(1, Math.round(crop.h * source.height)) : source.height;
  const scale = Math.max(w0, h0) < 2000 ? Math.min(3, 2000 / Math.max(w0, h0)) : 1;
  const margin = 40;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w0 * scale) + margin * 2;
  canvas.height = Math.round(h0 * scale) + margin * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, sx, sy, w0, h0, margin, margin, canvas.width - margin * 2, canvas.height - margin * 2);

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = image.data;
  const grey = new Uint8ClampedArray(px.length / 4);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  let low = 0;
  let high = 255;
  if (enhance) {
    // The 2nd and 60th percentiles: most of a page is paper, so its grey sits well above the median ink.
    const histogram = new Array(256).fill(0);
    for (const g of grey) histogram[g]++;
    const at = (share: number) => {
      let seen = 0;
      for (let v = 0; v < 256; v++) {
        seen += histogram[v];
        if (seen >= grey.length * share) return v;
      }
      return 255;
    };
    low = at(0.02);
    high = Math.max(low + 1, at(0.6));
  }
  for (let i = 0; i < grey.length; i++) {
    const g = enhance ? Math.max(0, Math.min(255, ((grey[i] - low) * 255) / (high - low))) : grey[i];
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = g;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** One line as Tesseract found it (it follows a slanted line), with its words. */
export type OcrLine = { words: OcrWord[]; x0: number; x1: number; y0: number; y1: number };

const MARKS_ONLY = /^(?:\(?\d+\s*[x×]\s*\d+\)?\s*)?\d{1,3}[.,'`’•·-]?$/u;
const NUMBER_ONLY = /^[0-9০-৯Il]{1,2}[a-z]?\s*[.,;:)।]?$/u;
const middle = (l: { y0: number; y1: number }) => (l.y0 + l.y1) / 2;

/**
 * Lines into rows across the page. Tesseract often reads a paper's question numbers (left) and marks (right) as
 * columns of their own; each such piece joins the text line beside it. The rest go top to bottom.
 */
export function rowsOf(lines: OcrLine[], width: number): OcrRow[] {
  const textOf = (l: OcrLine) => l.words.map((w) => w.text).join(' ').trim();
  const numbers = lines.filter((l) => l.x1 < width * 0.2 && NUMBER_ONLY.test(textOf(l)));
  const marks = lines.filter((l) => l.x0 > width * 0.78 && MARKS_ONLY.test(textOf(l)));
  const body = lines.filter((l) => !numbers.includes(l) && !marks.includes(l) && textOf(l))
    .sort((a, b) => middle(a) - middle(b) || a.x0 - b.x0);
  const nearest = (piece: OcrLine) => {
    let best: OcrLine | null = null;
    for (const l of body) {
      const gap = Math.abs(middle(l) - middle(piece));
      if (gap < Math.max(l.y1 - l.y0, piece.y1 - piece.y0) * 0.9 && (!best || gap < Math.abs(middle(best) - middle(piece)))) best = l;
    }
    return best;
  };
  const before = new Map<OcrLine, OcrWord[]>();
  const after = new Map<OcrLine, OcrWord[]>();
  const alone: OcrLine[] = [];
  for (const [pieces, side] of [[numbers, before], [marks, after]] as const) {
    for (const piece of pieces) {
      const line = nearest(piece);
      if (line) side.set(line, [...(side.get(line) ?? []), ...piece.words]);
      else alone.push(piece);
    }
  }
  return [...body, ...alone].sort((a, b) => middle(a) - middle(b)).map((l) => {
    const words = [...(before.get(l) ?? []), ...l.words, ...(after.get(l) ?? [])];
    // Cleaned again as a whole, for fixes across words (a space Tesseract put before a sign: "ন ং").
    return { words, text: cleanBangla(words.map((w) => w.text).join(' ')) };
  });
}

/** Reads one prepared page. onProgress gets 0–1 and Tesseract's status (loading the data, recognizing…). */
export async function recognize(canvas: HTMLCanvasElement, onProgress: (progress: number, status: string) => void,
  langs: OcrLangs = 'ben+eng'): Promise<OcrPage> {
  report = onProgress;
  const w = await getWorker(langs);
  const { data } = await w.recognize(canvas);
  const lines: OcrLine[] = data.lines.map((l) => ({
    x0: l.bbox.x0, x1: l.bbox.x1, y0: l.bbox.y0, y1: l.bbox.y1,
    words: l.words.filter((x) => x.text.trim())
      .map((x) => ({ text: cleanBangla(x.text.trim()), x0: x.bbox.x0, x1: x.bbox.x1, y0: x.bbox.y0, y1: x.bbox.y1, conf: x.confidence })),
  })).filter((l) => l.words.length);
  const rows = rowsOf(lines, canvas.width);
  return { rows, width: canvas.width, text: rows.map((r) => r.text).join('\n') };
}
