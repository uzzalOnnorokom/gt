import { isNative, SERVER } from './native';

// Pictures in question and concept texts: a line of its own, ![description](img:KEY){size}, drawn by QuestionText.
// The picture is in R2 (src/worker/media.ts); the app loads it from the site, since its own pages run elsewhere.

export const IMAGE_SIZES = ['small', 'medium', 'large', 'full'] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

export const IMAGE_LINE = /^\s*!\[([^\]\n]*)\]\(img:([a-z0-9]{16,64}\.(?:webp|jpg|png))\)(?:\{(small|medium|large|full)\})?\s*$/;
const IMAGE_LINES = new RegExp(IMAGE_LINE.source, 'gm');

export const imageLine = (key: string, size: ImageSize, alt = '') => `![${alt.replace(/[\]\n]/g, ' ').trim()}](img:${key}){${size}}`;

export const mediaUrl = (key: string) => `${isNative ? SERVER : ''}/api/media/${key}`;

export type TextImage = { line: string; alt: string; key: string; size: ImageSize };

/** The pictures in a text, in order. */
export function imagesIn(text: string): TextImage[] {
  return [...text.matchAll(IMAGE_LINES)].map((m) => ({ line: m[0], alt: m[1], key: m[2], size: (m[3] as ImageSize) ?? 'medium' }));
}

/** Crops, shrinks to at most 1600 px across and encodes a picture for upload: WebP where the browser can, else JPEG. */
export async function encodeImage(source: HTMLCanvasElement, crop: { x: number; y: number; w: number; h: number } | null) {
  const sx = crop ? crop.x * source.width : 0;
  const sy = crop ? crop.y * source.height : 0;
  const sw = crop ? crop.w * source.width : source.width;
  const sh = crop ? crop.h * source.height : source.height;
  const scale = Math.min(1, 1600 / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d')!;
  // Transparent PNGs get a white page behind them, as they would on paper.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const encode = (type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  for (const quality of [0.85, 0.7, 0.55]) {
    let blob = await encode('image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await encode('image/jpeg', quality);
    if (blob && blob.size <= 1_400_000) return { blob, width: canvas.width, height: canvas.height };
  }
  throw new Error('picture too large');
}
