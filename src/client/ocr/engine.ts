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
    // The photos are upscaled to about 300 dpi (prepare), so Tesseract need not guess the resolution.
    await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
    return w;
  }).catch((error) => {
    workers.delete(langs);
    throw error;
  });
  workers.set(langs, worker);
  return worker;
}

/** A point on the (turned) photo, as fractions of its width and height. */
export type Point = { x: number; y: number };
/** The four corners of the part to read, as a document scanner app has them: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];
export type PrepareOptions = { rotate: 0 | 90 | 180 | 270; enhance: boolean; corners?: Quad | null };

/** The whole photo, as corners. */
export const wholePhoto = (): Quad => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/**
 * The part inside the four corners pulled out to a flat, straight rectangle, as a document scanner app does with a
 * page photographed at an angle: each pixel of the result is looked up through the perspective map (a homography
 * from the unit square to the corners, Heckbert's formula) and blended from the four pixels around it.
 */
export function warp(source: HTMLCanvasElement, quad: Quad): HTMLCanvasElement {
  const pts = quad.map((p) => ({ x: p.x * source.width, y: p.y * source.height }));
  const [q0, q1, q2, q3] = pts;
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  // The result as big as the part's longer sides, at most 3000 px across.
  let width = Math.max(dist(q0, q1), dist(q3, q2));
  let height = Math.max(dist(q0, q3), dist(q1, q2));
  const fit = Math.min(1, 3000 / Math.max(width, height));
  width = Math.max(1, Math.round(width * fit));
  height = Math.max(1, Math.round(height * fit));
  const sx = q0.x - q1.x + q2.x - q3.x;
  const sy = q0.y - q1.y + q2.y - q3.y;
  let a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    [a, b, c, d, e, f, g, h] = [q1.x - q0.x, q3.x - q0.x, q0.x, q1.y - q0.y, q3.y - q0.y, q0.y, 0, 0];
  } else {
    const dx1 = q1.x - q2.x;
    const dx2 = q3.x - q2.x;
    const dy1 = q1.y - q2.y;
    const dy2 = q3.y - q2.y;
    const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
    a = q1.x - q0.x + g * q1.x;
    b = q3.x - q0.x + h * q3.x;
    c = q0.x;
    d = q1.y - q0.y + g * q1.y;
    e = q3.y - q0.y + h * q3.y;
    f = q0.y;
  }
  const from = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, source.width, source.height);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const to = ctx.createImageData(width, height);
  const W = source.width;
  const H = source.height;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const z = g * u + h * v + 1;
      const fx = Math.min(W - 1.001, Math.max(0, (a * u + b * v + c) / z - 0.5));
      const fy = Math.min(H - 1.001, Math.max(0, (d * u + e * v + f) / z - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const i00 = (y0 * W + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + W * 4;
      const i11 = i01 + 4;
      const o = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) {
        const top = from.data[i00 + k] * (1 - tx) + from.data[i10 + k] * tx;
        const bottom = from.data[i01 + k] * (1 - tx) + from.data[i11 + k] * tx;
        to.data[o + k] = top * (1 - ty) + bottom * ty;
      }
      to.data[o + 3] = 255;
    }
  }
  ctx.putImageData(to, 0, 0);
  return out;
}

/**
 * Where the paper's corners probably are: the bright page against a darker table or background. The page is the
 * bright region around the photo's middle (grown from there), and its corners are its points furthest towards each
 * corner of the photo. A photo that is all page, or where no clear page stands out, gets its own corners back.
 */
export function findCorners(source: HTMLCanvasElement): Quad {
  const scale = Math.min(1, 400 / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const grey = new Uint8Array(w * h);
  const histogram = new Array(256).fill(0);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    histogram[grey[i]]++;
  }
  // Otsu's threshold between the page and what is around it.
  let total = 0;
  for (let v = 0; v < 256; v++) total += v * histogram[v];
  let below = 0;
  let belowSum = 0;
  let best = 0;
  let threshold = 128;
  for (let v = 0; v < 256; v++) {
    below += histogram[v];
    if (!below || below === grey.length) continue;
    belowSum += v * histogram[v];
    const m0 = belowSum / below;
    const m1 = (total - belowSum) / (grey.length - below);
    const between = below * (grey.length - below) * (m0 - m1) ** 2;
    if (between > best) {
      best = between;
      threshold = v;
    }
  }
  // Grow the bright region from the brightest pixel near the middle (text on the page is dark, so start on paper).
  let start = -1;
  for (let r = 0; r < Math.min(w, h) / 4 && start < 0; r++) {
    for (let dy = -r; dy <= r && start < 0; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const i = (Math.floor(h / 2) + dy) * w + Math.floor(w / 2) + dx;
        if (grey[i] > threshold) {
          start = i;
          break;
        }
      }
    }
  }
  if (start < 0) return wholePhoto();
  // Dark text inside the page would split it, so the page is grown over a closed mask: a pixel counts when any
  // pixel within a few steps of it is bright.
  const bright = new Uint8Array(w * h);
  for (let i = 0; i < grey.length; i++) bright[i] = grey[i] > threshold ? 1 : 0;
  const reach = 3;
  const closed = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = 0;
      for (let dy = -reach; dy <= reach && !on; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -reach; dx <= reach; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w && bright[yy * w + xx]) {
            on = 1;
            break;
          }
        }
      }
      closed[y * w + x] = on;
    }
  }
  const seen = new Uint8Array(w * h);
  const queue = [start];
  seen[start] = 1;
  let count = 0;
  const corner = [{ v: Infinity, i: start }, { v: -Infinity, i: start }, { v: -Infinity, i: start }, { v: Infinity, i: start }];
  while (queue.length) {
    const i = queue.pop()!;
    count++;
    const x = i % w;
    const y = (i - x) / w;
    if (x + y < corner[0].v) corner[0] = { v: x + y, i };
    if (x - y > corner[1].v) corner[1] = { v: x - y, i };
    if (x + y > corner[2].v) corner[2] = { v: x + y, i };
    if (x - y < corner[3].v) corner[3] = { v: x - y, i };
    for (const n of [i - 1, i + 1, i - w, i + w]) {
      if (n < 0 || n >= w * h || seen[n] || !closed[n]) continue;
      if ((n === i - 1 && x === 0) || (n === i + 1 && x === w - 1)) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  const share = count / (w * h);
  if (share < 0.15 || share > 0.97) return wholePhoto();
  // The mask reached a few steps past the paper's edge; step the corners back in by as much, and a little more so the
  // table's edge does not come in as a dark line.
  const inset = (reach + 2) / Math.max(w, h);
  const at = (i: number, dx: number, dy: number): Point => ({
    x: Math.min(1, Math.max(0, (i % w) / w + dx * inset)),
    y: Math.min(1, Math.max(0, Math.floor(i / w) / h + dy * inset)),
  });
  return [at(corner[0].i, 1, 1), at(corner[1].i, -1, 1), at(corner[2].i, -1, -1), at(corner[3].i, 1, -1)];
}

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
export async function prepare(file: Blob, { rotate, enhance, corners }: PrepareOptions): Promise<HTMLCanvasElement> {
  const photo = await turned(file, rotate);
  // Only the part inside the corners, pulled straight; a small part is upscaled like a small photo.
  const source = corners ? warp(photo, corners) : photo;
  const w0 = source.width;
  const h0 = source.height;
  const scale = Math.max(w0, h0) < 2000 ? Math.min(3, 2000 / Math.max(w0, h0)) : 1;
  const margin = 40;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w0 * scale) + margin * 2;
  canvas.height = Math.round(h0 * scale) + margin * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, margin, margin, canvas.width - margin * 2, canvas.height - margin * 2);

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
export function rowsOf(lines: OcrLine[], width: number, markGaps = false): OcrRow[] {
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
    // markGaps: a gap far wider than a space (a table's or a box's cells) is kept as three spaces.
    const height = Math.max(1, l.y1 - l.y0);
    const joined = words.map((w, i) => (i && markGaps && w.x0 - words[i - 1].x1 > height * 1.5 ? '   ' : i ? ' ' : '') + w.text).join('');
    return { words, text: cleanBangla(joined), bold };
  });
}

/**
 * How Tesseract finds the text on the page: 'auto' lays out a whole paper (columns, headings, numbers in the margin);
 * 'block' takes it as one block of text, which reads a single question or passage more faithfully.
 */
export type OcrLayout = 'auto' | 'block';

/** Reads one prepared page. onProgress gets 0–1 and Tesseract's status (loading the data, recognizing…). */
export async function recognize(canvas: HTMLCanvasElement, onProgress: (progress: number, status: string) => void,
  langs: OcrLangs = 'ben+eng', layout: OcrLayout = 'auto'): Promise<OcrPage> {
  report = onProgress;
  const w = await getWorker(langs);
  // Page segmentation modes 3 (fully automatic) and 6 (a single uniform block of text).
  await w.setParameters({ tessedit_pageseg_mode: (layout === 'block' ? '6' : '3') as never });
  const { data } = await w.recognize(canvas);
  const lines: OcrLine[] = data.lines.map((l) => ({
    x0: l.bbox.x0, x1: l.bbox.x1, y0: l.bbox.y0, y1: l.bbox.y1,
    words: l.words.filter((x) => x.text.trim())
      .map((x) => ({ text: cleanBangla(x.text.trim()), x0: x.bbox.x0, x1: x.bbox.x1, y0: x.bbox.y0, y1: x.bbox.y1, conf: x.confidence })),
  })).filter((l) => l.words.length);
  markBold(lines, canvas);
  const rows = rowsOf(lines, canvas.width, langs === 'eng');
  return { rows, width: canvas.width, text: rows.map((r) => r.text).join('\n') };
}
