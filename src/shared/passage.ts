import type { SelfMark } from './types';

// English passages (migration 0020): the text, its blanks and how a typed answer is checked, shared by the
// Worker (which scores) and the app (which shows the text with a box in each blank).

export type PassageKind = 'gap' | 'written';
/** why: an optional note on why the answer is right, shown with it once a sitting ends. */
export type PassageBlank = { label: string; answer: string; why?: string };

/** The most passages one sitting may hold. */
export const MAX_PASSAGES_PER_ATTEMPT = 30;

/** A blank in the text: [a] … [j], [k], or [1] … [99]. */
export const BLANK = /\[([a-z]{1,2}|[1-9][0-9]?)\]/g;

/** The blanks in the order they first appear, each with how many times it is written. */
export function blanksIn(body: string): { label: string; count: number }[] {
  const seen = new Map<string, number>();
  for (const m of body.matchAll(BLANK)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  return [...seen].map(([label, count]) => ({ label, count }));
}

/** The text cut at its blanks: strings between them, and { label, part } for each blank (part counts from 0). */
export function splitBody(body: string): (string | { label: string; part: number })[] {
  const out: (string | { label: string; part: number })[] = [];
  const parts = new Map<string, number>();
  let last = 0;
  for (const m of body.matchAll(BLANK)) {
    out.push(body.slice(last, m.index));
    const part = parts.get(m[1]) ?? 0;
    parts.set(m[1], part + 1);
    out.push({ label: m[1], part });
    last = m.index! + m[0].length;
  }
  out.push(body.slice(last));
  return out;
}

/** "~ sample" is a sample answer; otherwise accepted answers split by "|", each split into parts by "...". */
export function readAnswer(answer: string): { sample: boolean; accepted: string[][] } {
  const text = answer.trim();
  const sample = text.startsWith('~');
  const rest = sample ? text.slice(1).trim() : text;
  return {
    sample,
    accepted: rest.split('|').map((one) => one.split(/\s*(?:\.\.\.|…)\s*/u).map((p) => p.trim())).filter((a) => a.some(Boolean)),
  };
}

/** An answer as shown to people: accepted ones with " / ", parts with " … ". */
export const showAnswer = (answer: string) =>
  readAnswer(answer).accepted.map((a) => a.join(' … ')).join(' / ');

// Typed answers match ignoring case, spaces, curly quotes, a full stop at the end, and how a cross is written.
const CROSS = /^(?:x|×|✕|✗|✘|╳|-|–|—|no article|none)$/u;
export function normalizeTyped(value: string) {
  const text = value.normalize('NFC').toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/gu, ' ').trim().replace(/^["']+|["']+$/g, '').replace(/[.,;:!?]+$/u, '').trim();
  return CROSS.test(text) ? 'x' : text;
}

export type BlankResult = 'right' | 'wrong' | 'self';

/** A gap's typed parts against its answer: right, wrong, or 'self' when the answer is a sample to judge by eye. */
export function checkBlank(answer: string, typed: string[] | undefined): BlankResult {
  const { sample, accepted } = readAnswer(answer);
  if (sample) return 'self';
  const given = (typed ?? []).map(normalizeTyped);
  if (!given.some(Boolean)) return 'wrong';
  return accepted.some((a) => a.length === given.length && a.every((p, i) => normalizeTyped(p) === given[i])
    // One box for a blank written twice still counts when the parts are typed together ("what does … look like").
    || (given.filter(Boolean).length === 1 && normalizeTyped(a.join(' ')) === given.filter(Boolean)[0]))
    ? 'right' : 'wrong';
}

/** A passage's score from its blanks' results, or the student's own mark for a written one. */
export function passageScore(kind: PassageKind, marks: number, judged: Record<string, string>, blankCount: number, selfMark: SelfMark | null) {
  if (kind === 'written') return selfMark === 'knew' ? marks : selfMark === 'partly' ? marks / 2 : 0;
  const right = Object.values(judged).filter((v) => v === 'right').length;
  return blankCount ? Math.round((marks * right / blankCount) * 100) / 100 : 0;
}

/** What makes two passages the same: kind, instruction and text, ignoring case and spacing. */
export async function passageHash(kind: PassageKind, instruction: string, body: string) {
  const normalize = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  const data = new TextEncoder().encode(JSON.stringify([kind, normalize(instruction), normalize(body)]));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
