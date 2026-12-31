import { blanksIn } from '../../shared/passage';
import type { OcrLayout } from './engine';
import type { SubjectNode } from '../../shared/types';
import { convertBlanks, guessTopic, joinLines, marksOf, topicKeyOf, topicKindOf } from '../passageMarkup';

// English passages read by OCR, tidied by what each topic's questions look like on paper (the shapes the passage
// guides describe, src/client/passageMarkup.ts): a box of words above the sentences, sentences labelled (a) (b) …
// each on its own line, a word list for synonyms, blanks lettered a, b, c … in order, or no passage at all for a
// letter or a composition. Then the passages become markup for the Markup tab.

// Topics whose text is sentences labelled (a), (b) …, each on its own line.
const SENTENCE_TOPICS = new Set(['box', 'completing', 'transformation', 'tags', 'synonyms', 'suffix']);
// Of those, the ones whose sentences each hold a blank (or one blank written twice), which takes the sentence's letter.
const BLANK_SENTENCE_TOPICS = new Set(['box', 'completing', 'tags', 'suffix']);
// Topics with no passage under the instruction: the student writes it all.
const INSTRUCTION_ONLY = new Set(['letter', 'report', 'paragraph', 'composition', 'dialogue']);
// Topics laid out as a table or a list (the box of words, the word list), which Tesseract's one-block mode drops.
const TABLE_TOPICS = new Set(['box', 'synonyms']);

/** How to have Tesseract read a photo of one topic's questions: one block of text, unless it holds a table or list. */
export function ocrLayoutFor(topic: string | undefined): OcrLayout {
  const key = topic ? topicKeyOf(topic) : null;
  return key && !TABLE_TOPICS.has(key) ? 'block' : 'auto';
}

const LINE_LABEL = /^(\s*)\(([a-z]{1,2})\)/;
// A blank's dashes, which OCR may break with a space ("-------- --").
const DASH_RUN = /[-_—–‒~=](?:\s?[-_—–‒~=.…]){2,}/g;

/** Sentence labels running a, b, c … down the lines, as on paper (OCR reads "(d)" as "(da)" or "(cl)"). */
function relabelSentences(text: string) {
  let next = 0;
  return text.split('\n').map((line) => (LINE_LABEL.test(line) ? line.replace(LINE_LABEL, `$1(${String.fromCharCode(97 + next++)})`) : line)).join('\n');
}

/** Each labelled sentence's blank takes its letter: "(b) We ---- hurry up." → "(b) We [b] hurry up." */
function blanksBySentence(text: string) {
  return text.split('\n').map((line) => {
    const m = LINE_LABEL.exec(line);
    return m ? line.slice(0, m[0].length) + line.slice(m[0].length).replace(DASH_RUN, `[${m[2]}]`) : line;
  }).join('\n');
}

/** Mistakes Tesseract makes in English that no word has: a bar for I, a zero or a one inside a word, curly quotes. */
export function fixEnglishOcr(text: string) {
  return text
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/(^|[\s"(])\|(?=[\s'.,]|$)/gm, '$1I')
    .replace(/(?<=[a-z])0(?=[a-z])/g, 'o')
    .replace(/(?<=[a-z])1(?=[a-z])/g, 'l')
    .replace(/\s+([,.;:?!])(?=\s|$)/g, '$1');
}

/** Sentences labelled (b), (c) … that OCR ran onto the line before, each put back on a line of its own. */
export function splitLabelled(text: string) {
  let out = text;
  let from = 0;
  for (const label of 'abcdefghij') {
    const re = new RegExp(`\\(${label}\\)\\s`, 'g');
    re.lastIndex = from;
    const m = re.exec(out);
    if (!m) break;
    if (m.index > 0 && out[m.index - 1] !== '\n') {
      out = `${out.slice(0, m.index).trimEnd()}\n${out.slice(m.index)}`;
      from = m.index + 1;
    } else {
      from = m.index + 1;
    }
  }
  return out;
}

/** The words in the box (lines above the first labelled sentence), one per line, and the text under it. */
function takeBox(text: string): { box: string | null; text: string } {
  const lines = text.split('\n');
  const first = lines.findIndex((l) => /^\s*\(?[a-j]\)/.test(l));
  if (first <= 0) return { box: null, text };
  // A box printed as a table: its cells stand apart by a wide gap (three spaces, see rowsOf) or a ruled bar.
  const items = lines.slice(0, first).flatMap((l) => l.split(/\s{3,}|\s*[|¦]\s*/)).map((x) => x.trim()).filter((x) => x && !/^[\W_]+$/.test(x));
  return { box: items.length ? items.join('\n') : null, text: lines.slice(first).join('\n') };
}

/** "(a) essential (synonym)" as the markup wants it, with its blank: "(a) essential (synonym): [a]". */
function synonymLine(line: string) {
  const m = /^\s*\(?([a-j])\)\s*([A-Za-z][\w'-]*)\s*\(\s*(synonym|antonym)\s*\)\s*[:\-–—_.\s]*$/i.exec(line);
  return m ? `(${m[1]}) ${m[2]} (${m[3].toLowerCase()}): [${m[1]}]` : line;
}

/**
 * Blanks lettered in the order they come: OCR misreads a blank's letter often (c for e, l for i), but a paper's blanks
 * run a, b, c … So when the letters found are not in that order, they are given it, a blank written twice keeping one.
 */
function relabel(body: string) {
  const found = blanksIn(body).map((b) => b.label);
  if (!found.length || found.some((l) => !/^[a-z]$/.test(l))) return body;
  if (found.every((l, i) => l === String.fromCharCode(97 + i))) return body;
  const map = new Map(found.map((l, i) => [l, String.fromCharCode(97 + i)]));
  return body.replace(/\[([a-z])\]/g, (whole, l: string) => (map.has(l) ? `[${map.get(l)}]` : whole));
}

/** A question's text as OCR read it, made tidier for its topic, for the OCR tab's cards. */
export function tidyOcrText(topic: string | undefined, text: string) {
  const key = topic ? topicKeyOf(topic) : null;
  const fixed = fixEnglishOcr(text);
  return key && SENTENCE_TOPICS.has(key) ? relabelSentences(splitLabelled(fixed)) : fixed;
}

/** A passage's parts from its OCR text, by its topic: the instruction, the box, and the text with its blanks. */
export function tidyPassage(topicKey: string | null, instruction: string, rest: string): { instruction: string; body: string; box: string | null } {
  const head = fixEnglishOcr(instruction).replace(/\s+/g, ' ').trim();
  let text = fixEnglishOcr(rest);
  if (topicKey && INSTRUCTION_ONLY.has(topicKey)) {
    return { instruction: [head, text.replace(/\s+/g, ' ').trim()].filter(Boolean).join(' '), body: '', box: null };
  }
  let box: string | null = null;
  if (topicKey === 'box') ({ box, text } = takeBox(text));
  if (topicKey && SENTENCE_TOPICS.has(topicKey)) text = relabelSentences(splitLabelled(text));
  if (topicKey && BLANK_SENTENCE_TOPICS.has(topicKey)) text = blanksBySentence(text);
  if (topicKey === 'synonyms') text = text.split('\n').map(synonymLine).join('\n');
  let body = joinLines(convertBlanks(text)).replace(/[ \t]{2,}/g, ' ');
  if (topicKindOf(topicKey ?? '') !== 'written') body = relabel(body);
  return { instruction: head, body, box };
}

/** Passages split out of OCR as markup, each tidied by its topic (chosen, found, or guessed from the instruction). */
export function ocrToPassageMarkup(className: string, subject: SubjectNode | undefined,
  questions: { number: string; text: string; marks: string; section: string; topic?: string }[]) {
  const lines = [`@class: ${className}`, `@subject: ${subject?.name ?? ''}`, ''];
  questions.forEach((q, i) => {
    const [first = '', ...rest] = q.text.trim().split('\n');
    const guess = q.topic ? { name: q.topic, kind: topicKindOf(q.topic) ?? 'written' } : guessTopic(first, subject);
    const tidy = tidyPassage(guess ? topicKeyOf(guess.name) : null, first, rest.join('\n'));
    const labels = blanksIn(tidy.body);
    const kind = labels.length ? 'gap' : guess?.kind ?? 'written';
    lines.push(`=== ${/^\d+$/.test(q.number) ? q.number : i + 1}`);
    if (q.section) lines.push(`@chapter: ${q.section}`);
    if (guess) lines.push(`@topic: ${guess.name}`);
    lines.push(`@type: ${kind}`);
    const marks = marksOf(q.marks);
    if (marks) lines.push(`@marks: ${marks}`);
    lines.push(`Q: ${tidy.instruction}`);
    if (tidy.box) lines.push('B:', tidy.box);
    if (tidy.body) lines.push('P:', tidy.body);
    lines.push('A:');
    if (kind === 'gap') for (const b of labels) lines.push(`${b.label}) `);
    lines.push('');
  });
  return lines.join('\n');
}
