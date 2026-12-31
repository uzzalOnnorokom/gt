import { createWorker, type Worker } from 'tesseract.js';
import { cleanBangla } from './clean';

// Tesseract in the browser (tesseract.js), with the same tessdata_best ben + eng the desktop Bangla OCR app uses.
// The worker, core and language data are served by the site from /ocr (see ocrAssets in vite.config.ts).

/** One word with its box on the prepared image; bold when its ink is much heavier than the page's usual. */
export type OcrWord = { text: string; x0: number; x1: number; y0: number; y1: number; conf: number; bold?: boolean };
/** One row of text across the page: words whose middles share a height, left to right. bold: most of it is bold. */
export type OcrRow = { text: string; words: OcrWord[]; bold?: boolean };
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

// Straightening: a photo held at a slant reads far worse. The angle is the one at which the ink's rows line up best:
// the dark pixels, turned by each angle, fall into the fewest, fullest rows (the projection profile's peak).
const MAX_SKEW = 8;

/** The page's slant in degrees (+ when its lines go down to the right), 0 when it is straight or cannot be told. */
function skewOf(grey: Uint8ClampedArray, width: number, height: number) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 900));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (grey[y * width + x] < 110) {
        xs.push(x / step);
        ys.push(y / step);
      }
    }
  }
  if (xs.length < 200) return 0;
  const score = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    const rows = new Map<number, number>();
    for (let i = 0; i < xs.length; i++) {
      const r = Math.round(ys[i] * cos - xs[i] * sin);
      rows.set(r, (rows.get(r) ?? 0) + 1);
    }
    let sum = 0;
    for (const n of rows.values()) sum += n * n;
    return sum;
  };
  let best = 0;
  let bestScore = score(0);
  for (const [from, to, by] of [[-MAX_SKEW, MAX_SKEW, 0.5], [-0.5, 0.5, 0.1]] as const) {
    const centre = by === 0.5 ? 0 : best;
    for (let d = from; d <= to + 1e-9; d += by) {
      const value = score(centre + d);
      if (value > bestScore) {
        bestScore = value;
        best = centre + d;
      }
    }
  }
  return Math.abs(best) < 0.2 ? 0 : best;
}

/** The canvas turned by -degrees about its middle on white, so slanted lines come out level. */
function straightened(canvas: HTMLCanvasElement, degrees: number) {
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-degrees * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

/**
 * Black text on white, for photos: each pixel is compared with the average of the area around it (Bradley's
 * adaptive threshold), so a shadow or a lit corner does not turn whole parts of the page black or white.
 */
function binarize(grey: Uint8ClampedArray, width: number, height: number) {
  const window = Math.max(15, Math.round(width / 40)) | 1;
  const half = window >> 1;
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 1; y <= height; y++) {
    let row = 0;
    for (let x = 1; x <= width; x++) {
      row += grey[(y - 1) * width + (x - 1)];
      sums[y * (width + 1) + x] = sums[(y - 1) * (width + 1) + x] + row;
    }
  }
  const out = new Uint8ClampedArray(grey.length);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const area = (x1 - x0) * (y1 - y0);
      const sum = sums[y1 * (width + 1) + x1] - sums[y0 * (width + 1) + x1] - sums[y1 * (width + 1) + x0] + sums[y0 * (width + 1) + x0];
      out[y * width + x] = grey[y * width + x] * area < sum * 0.85 ? 0 : 255;
    }
  }
  return out;
}

/**
 * Grey, turned, upscaled when small, and with a white margin (tight crops make Tesseract misread words), as in
 * ocr.py. Then straightened when the photo is slanted. Enhance makes it black text on white, evening out shadows
 * and poor light (see binarize).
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

  const greyOf = (c: HTMLCanvasElement) => {
    const px = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
    const grey = new Uint8ClampedArray(px.length / 4);
    for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    return grey;
  };
  let page = canvas;
  let grey = greyOf(page);
  const skew = skewOf(enhance ? binarize(grey, page.width, page.height) : grey, page.width, page.height);
  if (skew) {
    page = straightened(page, skew);
    grey = greyOf(page);
  }
  const values = enhance ? binarize(grey, page.width, page.height) : grey;
  const pageCtx = page.getContext('2d', { willReadFrequently: true })!;
  const image = pageCtx.getImageData(0, 0, page.width, page.height);
  for (let i = 0; i < values.length; i++) image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = values[i];
  pageCtx.putImageData(image, 0, 0);
  return page;
}

/**
 * Marks bold words: a word's strokes against the page's usual width. Tesseract's LSTM engine does not report bold,
 * and a paper's instructions ("Fill in the blanks …") are printed bold. A stroke's width is the average length of the
 * dark runs across the word's rows; the share of dark pixels in a box tells bold apart far less, as boxes hold space.
 */
function markBold(lines: OcrLine[], canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const strokeOf = (w: OcrWord) => {
    const width = Math.max(1, w.x1 - w.x0);
    const height = Math.max(1, w.y1 - w.y0);
    const px = ctx.getImageData(w.x0, w.y0, width, height).data;
    let dark = 0;
    let runs = 0;
    for (let y = 0; y < height; y++) {
      let inside = false;
      for (let x = 0; x < width; x++) {
        const isDark = px[(y * width + x) * 4] < 128;
        if (isDark) {
          dark++;
          if (!inside) runs++;
        }
        inside = isDark;
      }
    }
    return runs ? dark / runs : 0;
  };
  // Words of three letters or more; short ones and numbers vary too much to tell.
  const measured = lines.flatMap((l) => l.words).filter((w) => /[A-Za-z]{3}/.test(w.text)).map((w) => ({ w, stroke: strokeOf(w) }));
  if (measured.length < 8) return;
  const sorted = measured.map((m) => m.stroke).sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length / 2)];
  for (const m of measured) m.w.bold = m.stroke > usual * 1.25;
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
    const lettered = words.filter((w) => /[A-Za-z]{3}/.test(w.text));
    const bold = lettered.length >= 2 && lettered.filter((w) => w.bold).length >= lettered.length * 0.6;
    return { words, text: cleanBangla(words.map((w) => w.text).join(' ')), bold };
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
  markBold(lines, canvas);
  const rows = rowsOf(lines, canvas.width);
  return { rows, width: canvas.width, text: rows.map((r) => r.text).join('\n') };
}
