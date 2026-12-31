import type { OcrRow } from './engine';

// Turns OCR rows of a question paper into questions, by the rules of one kind of paper. Only Govt IT Exam papers
// (recruitment tests: numbered questions, marks in a right-hand column, parts A. B. / a) b) / i. ii.) have rules
// so far; other classes get theirs here later.

export type OcrQuestion = {
  id: string;
  /** The number on the paper ("5", "6a"), or empty when the scan cut it off. */
  number: string;
  text: string;
  /** The marks from the right-hand column ("10", "(5x6) 30"), kept apart from the question. */
  marks: string;
  /** A heading the paper gave the questions under it ("Subject Related (Question 6 to 20)"). */
  section: string;
  /** English passages: the topic it goes under, chosen on the page or found from its instruction. */
  topic?: string;
};

/** What the top of the paper says about the exam. */
export type OcrExamInfo = { title: string; post: string; jobId: string; marks: string; time: string };

export type ExtractResult = { info: OcrExamInfo; questions: OcrQuestion[] };

export type OcrProfile = 'govt-it' | 'english';

/** The class's extraction rules, or null when it has none yet. */
export const ocrProfileOf = (className: string | undefined): OcrProfile | null => (/govt\s*it/i.test(className ?? '') ? 'govt-it' : null);

const newId = () => Math.random().toString(36).slice(2, 10);

// A question number at the start of a row: "5.", "6)", "6a.", "20" (OCR often drops the dot before a capital).
const NUMBER = /^\s*([0-9০-৯]{1,2}[a-z]?|[1Il][0-9০-৯Il])\s*[.,;)।:]\s*(.*)$/u;
const BARE_NUMBER = /^\s*([0-9০-৯]{1,2})\s+(?=[A-Z(])(.*)$/u;
// A part inside a question: A. B. / a) b) / (a) / i. ii. / I. II.
const PART = /^\s*(?:\(?[A-Za-j]\)|[A-Za-j][.)]|\(?(?:i{1,3}|iv|v|vi{0,3}|ix|x)[.)]|(?:I{1,3}|IV|V|VI{0,3}|IX|X)[.)])\s+/u;
// Marks in the right-hand column: "10", "10.", "10•", "(5x6)", "30".
// Marks are two or three digits ("10", "30"), or a split like "(5x6)".
const MARK_WORD = /^(?:\(?[0-9০-৯]+\s*[x×]\s*[0-9০-৯sSoO]+\)?|[0-9০-৯]{2,3}[.,'`’•·°*-]?)$/u;
const MARK_TAIL = /[.,'`’•·°*-]$/u;
const HEADING = /question\s*\d+\s*(?:to|-|–)\s*\d+/iu;
const NOISE = /scanned with camscanner|^\W{0,3}$/iu;

// Bangla digits, and l or I read for 1, in a question number.
const asciiDigits = (n: string) => n.replace(/[০-৯]/gu, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/[Il]/g, '1');
const numberValue = (n: string) => Number.parseInt(asciiDigits(n), 10);
// Specks at the left edge OCR reads as text before a question ("_", "‘", "=", "Ra").
const LEAD_JUNK = /^(?:[\s_‘’'"`=,.;:|—–~-]+|\S{1,2}\s+(?=[0-9০-৯Il]{1,2}\s*[.,;)।:]))/u;
const tidy = (text: string) => text.replace(LEAD_JUNK, '').trim();

/**
 * Where the page's marks column starts: the median left edge of mark-like words ending rows at the right.
 * A number that ends a line short of it is part of the sentence ("increases by 25 percent" broken at 25).
 */
function marksColumn(rows: OcrRow[], width: number) {
  const xs = rows.map((r) => r.words[r.words.length - 1])
    .filter((w) => w && w.x0 > width * 0.82 && MARK_WORD.test(w.text)).map((w) => w.x0).sort((a, b) => a - b);
  return xs.length ? xs[Math.floor(xs.length / 2)] - width * 0.025 : width * 0.82;
}

/** Splits the marks off the end of a row: words in the marks column that look like marks. */
function splitMarks(row: OcrRow, width: number, column: number) {
  const words = [...row.words];
  const marks: string[] = [];
  while (words.length > 1 && words[words.length - 1].x0 >= column && MARK_WORD.test(words[words.length - 1].text)) {
    marks.unshift(words.pop()!.text.replace(MARK_TAIL, ''));
  }
  // A row that is only marks (the column read as its own row) belongs to the question above.
  if (words.length === 1 && words[0].x0 >= column && MARK_WORD.test(words[0].text)) {
    return { text: '', marks: asciiDigits([words[0].text.replace(MARK_TAIL, ''), ...marks].join(' ')) };
  }
  return {
    text: row.text === words.map((w) => w.text).join(' ') ? row.text : words.map((w) => w.text).join(' '),
    // A speck after two digits often reads as a Bangla digit ("20০").
    marks: asciiDigits(marks.join(' ').replace(/(\d{2})[০-৯](?=\s|$)/gu, '$1')).replace(/[sS]\)/g, '5)').replace(/[oO]\)/g, '0)'),
  };
}

function examInfo(lines: string[]): OcrExamInfo {
  const all = lines.join('\n');
  const pick = (re: RegExp) => re.exec(all)?.[1]?.trim() ?? '';
  return {
    title: pick(/((?:recruitment|written|preliminary)[^\n]*?(?:test|exam(?:ination)?)\s*\d{4})/i),
    post: pick(/post\s*[:：]\s*([^\n]*?)(?:\s*[-–•·]\s*job\b|$)/im),
    jobId: pick(/job\s*id\s*[-:：]?\s*([0-9]{3,})/i),
    marks: pick(/marks?\s*[:：]\s*(\d+)/i),
    time: pick(/time\s*[:：]\s*([^\n|]*?hours?)/i),
  };
}

/** Govt IT Exam papers: pages in order, each as rows with the page width (for the marks column). */
export function extractGovtIt(pages: { rows: OcrRow[]; width: number }[]): ExtractResult {
  const questions: OcrQuestion[] = [];
  const header: string[] = [];
  let current: OcrQuestion | null = null;
  let section = '';
  let lastNumber = 0;

  // Rows since the current question started, so a number read beside its second line still names it.
  let rowsIn = 0;
  const start = (number: string, text: string, marks: string) => {
    current = { id: newId(), number, text, marks, section };
    questions.push(current);
    if (number) lastNumber = numberValue(number);
    rowsIn = 0;
  };
  // Numbers run in order, so a question whose number was misread ("3." for 8) or cut off takes the next one.
  const next = () => (lastNumber ? String(lastNumber + 1) : '');

  for (const page of pages) {
    const column = marksColumn(page.rows, page.width);
    for (const row of page.rows) {
      if (NOISE.test(row.text.trim())) continue;
      const { text: raw, marks } = splitMarks(row, page.width, column);
      const text = tidy(raw);
      const q = current as OcrQuestion | null;
      rowsIn++;
      if (!text) {
        if (q && marks && !q.marks) q.marks = marks;
        continue;
      }
      if (HEADING.test(text) && !NUMBER.test(text)) {
        section = text;
        current = null;
        continue;
      }
      const numbered = NUMBER.exec(text);
      const bare = !numbered && BARE_NUMBER.exec(text);
      // A question number has a Latin digit; a Bangla digit alone is more often a misread part label ("b." → "৮").
      let match = [numbered, bare].find((m) => m && /[0-9]/.test(m[1]) && numberValue(m[1]) > 0) ?? null;
      // Papers end question numbers with "." and part labels with ")": "4)" with no marks is a misread "g)".
      if (match && match === numbered && /^\s*\S+?\s*\)/u.test(text) && !marks) match = null;
      // A number starts a question when it follows the last one (or is the first seen), so "2 bits" in a
      // sentence does not. A number with its own marks always does.
      if (match) {
        const value = numberValue(match[1]);
        const rest = tidy(match[2]);
        if (q && q.number && value === numberValue(q.number) && rowsIn <= 2 && !marks) {
          // The question's own number again, read beside its second line.
          q.text = `${q.text} ${rest}`;
          continue;
        }
        const follows = lastNumber === 0 ? value <= 30 : value === lastNumber + 1 || (value === lastNumber && /[a-z]$/.test(match[1]));
        if (follows && q && !q.number && q.marks && rowsIn <= 2 && !marks) {
          // The number sat beside the question's second line; the first (with the marks) started it.
          q.number = match[1];
          lastNumber = value;
          q.text = `${q.text} ${rest}`;
          continue;
        }
        if (follows || (marks && value > lastNumber && value <= lastNumber + 3)) {
          start(match[1], rest, marks);
          continue;
        }
        if (marks) {
          start(next(), rest, marks);
          continue;
        }
      }
      // Before the first numbered question, the paper's header; but a row with marks there is a question whose
      // number the scan cut off ("rite an Essay in Bangla: …  10").
      if (!q && !questions.length && !marks) {
        header.push(text);
        continue;
      }
      if (marks && (!q || q.marks) && !PART.test(text)) {
        start(next(), text, marks);
        continue;
      }
      if (!q) {
        start('', text, marks);
        continue;
      }
      // Parts start their own line; anything else continues the line above.
      q.text = q.text ? `${q.text}${PART.test(text) ? '\n' : ' '}${text}` : text;
      if (marks && !q.marks) q.marks = marks;
    }
  }
  // Questions before the first numbered one whose numbers the scan cut off: when they fill the gap exactly, 1, 2…
  const first = questions.findIndex((x) => x.number);
  if (first > 0 && numberValue(questions[first].number) === first + 1) {
    questions.slice(0, first).forEach((x, i) => { x.number = String(i + 1); });
  }
  for (const x of questions) x.text = x.text.replace(/\s+(?:\d{1,3}[°*·•'`’]|[°*·•])$/u, '').trim();
  return { info: examInfo(header), questions };
}

// English Second Paper (HSC model questions): numbered questions 1, 2, … under "Model Question 01" (the chapter
// "Model Question 1"), each an
// instruction ending in its marks ("0.5x10=5", "1x5=5", or "05" at the end of the line), then the text.
const ENGLISH_NOISE = /^\W{0,3}$|^\W*\d{3}\W*$|advanced learner|^\W*model questions?\W*$|camscanner/i;
const ENGLISH_HEADER = /^\W*(part\s*[ab]\b|english\s+(first|second|1st|2nd)\s+paper|full\s*marks|\[?answer all)/i;
const MODEL = /model\s*question\s*[:\-]?\s*\(?\s*([0-9oOlI]{1,2})/i;
const ENGLISH_NUMBER = /^\W{0,2}(\d{1,2})\s*[.,]\s+(.*)$/;
const SPLIT_MARKS = /\(?\s*([0-9oO]+(?:\s*[.,]\s*\d+)?)\s*[x×*]\s*([0-9oOlI]{1,2})\s*[=-]?\s*([0-9oOlI]{1,3}(?:\.\d)?)?\s*\)?/;
const INSTRUCTION = /^\W?(read|fill|complete|change|identify|use|write|rewrite|suppose|there|are|is|do|make|form|add|answer|give)\b/i;
const END_MARKS = /\s+(0?[1-9]\d?)\s*$/;

/** The question's marks from "0.5x10=5" (OCR may run "=5" into "55"), or a number closing the instruction line. */
function englishMarks(text: string): { marks: string; rest: string } | null {
  const split = SPLIT_MARKS.exec(text);
  if (split) {
    const digits = (v: string) => v.replace(/[oO]/g, '0').replace(/[lI]/g, '1').replace(/\s+/g, '').replace(',', '.');
    const each = Number(digits(split[1]));
    const count = Number(digits(split[2]));
    const total = each * count;
    return { marks: `${digits(split[1])}x${count}=${total}`, rest: (text.slice(0, split.index) + text.slice(split.index + split[0].length)).trim() };
  }
  const end = END_MARKS.exec(text);
  return end ? { marks: String(Number(end[1])), rest: text.slice(0, end.index).trim() } : null;
}

export function extractEnglish(pages: { rows: OcrRow[]; width: number }[]): ExtractResult {
  const questions: (OcrQuestion & { lines: string[]; marksAt: number })[] = [];
  let section = '';
  let lastNumber = 0;
  let current: (typeof questions)[number] | null = null;
  for (const page of pages) {
    for (const row of page.rows) {
      const text = row.text.trim();
      if (!text || ENGLISH_NOISE.test(text)) continue;
      const model = MODEL.exec(text);
      if (model) {
        section = `Model Question ${Number(model[1].replace(/[oO]/g, '0').replace(/[lI]/g, '1'))}`;
        lastNumber = 0;
        current = null;
        continue;
      }
      if (ENGLISH_HEADER.test(text)) continue;
      const numbered = ENGLISH_NUMBER.exec(text);
      // A number starts a question only in order, so "2. " inside a passage does not; the first one seen may be
      // any (a photo of a later page starts at 5).
      const value = numbered ? Number(numbered[1]) : 0;
      // A number OCR missed is skipped when the next one starts an instruction ("Read …", "Fill …", "Write …").
      const skipped = numbered && value > lastNumber && value <= lastNumber + 3 && INSTRUCTION.test(numbered[2]);
      if (numbered && (value === lastNumber + 1 || skipped || (lastNumber === 0 && value >= 1 && value <= 20))) {
        lastNumber = value;
        current = { id: newId(), number: numbered[1], text: '', marks: '', section, lines: [numbered[2]], marksAt: -1 };
        questions.push(current);
      } else if (current) {
        current.lines.push(text);
      } else {
        continue;
      }
      // The marks close the instruction, on its first lines.
      if (current.marksAt < 0 && current.lines.length <= 3) {
        const last = current.lines.length - 1;
        const found = englishMarks(current.lines[last]);
        if (found && (SPLIT_MARKS.test(current.lines[last]) || last === 0)) {
          current.marks = found.marks;
          current.lines[last] = found.rest;
          current.marksAt = last;
        }
      }
    }
  }
  for (const q of questions) {
    // The instruction on the first line, the passage under it.
    let head: string[];
    let body: string[];
    if (q.marksAt >= 0) {
      head = q.lines.slice(0, q.marksAt + 1);
      body = q.lines.slice(q.marksAt + 1);
    } else {
      // No marks: the instruction ends at the first full stop or colon of the first line.
      const first = q.lines[0];
      const cut = first.search(/[.:?](\s|$)/);
      head = [cut >= 0 ? first.slice(0, cut + 1) : first];
      body = [cut >= 0 ? first.slice(cut + 1).trim() : '', ...q.lines.slice(1)].filter(Boolean);
    }
    q.text = [head.join(' ').replace(/\s+/g, ' ').trim(), ...body].join('\n');
  }
  return { info: { title: section, post: '', jobId: '', marks: '', time: '' }, questions: questions.map(({ lines, marksAt, ...q }) => q) };
}

/**
 * An English paper split at its bold rows: papers print each question's instruction in bold, so a bold row (or a
 * run of them) starts a passage and the plain rows under it are its text, with a blank line where the page leaves a
 * gap between paragraphs. topicOf names each passage's topic from its instruction. A page without any bold row
 * (a light or blurred photo) is split by its question numbers instead (extractEnglish).
 */
export function extractEnglishByBold(read: { rows: OcrRow[]; width: number }[], topicOf: (instruction: string) => string): ExtractResult {
  // A speck or a shadow's edge read as a letter or two, which Tesseract itself doubts, is left out.
  const pages = read.map((p) => ({
    ...p,
    rows: p.rows.filter((r) => r.text.trim().length > 4 || r.words.reduce((sum, w) => sum + w.conf, 0) / r.words.length >= 70),
  }));
  if (!pages.some((p) => p.rows.some((r) => r.bold))) {
    const result = extractEnglish(pages);
    return { ...result, questions: result.questions.map((q) => ({ ...q, topic: topicOf(q.text.split('\n')[0]) })) };
  }
  const parts: { head: string[]; body: string[]; section: string }[] = [];
  let section = '';
  let current: (typeof parts)[number] | null = null;
  let lastBold = false;
  for (const page of pages) {
    const boxes = page.rows.map((r) => ({ y0: Math.min(...r.words.map((w) => w.y0)), y1: Math.max(...r.words.map((w) => w.y1)) }));
    const heights = boxes.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
    const lineHeight = heights[Math.floor(heights.length / 2)] ?? 0;
    let lastBottom: number | null = null;
    page.rows.forEach((row, i) => {
      const text = row.text.trim();
      if (!text || ENGLISH_NOISE.test(text)) return;
      const model = MODEL.exec(text);
      if (model && text.length < 40) {
        section = `Model Question ${Number(model[1].replace(/[oO]/g, '0').replace(/[lI]/g, '1'))}`;
        lastBold = false;
        return;
      }
      if (ENGLISH_HEADER.test(text)) return;
      const gap = lastBottom === null ? 0 : boxes[i].y0 - lastBottom;
      lastBottom = boxes[i].y1;
      if (row.bold) {
        if (!current || !lastBold) {
          current = { head: [], body: [], section };
          parts.push(current);
        }
        current.head.push(text);
      } else {
        if (!current) {
          current = { head: [], body: [], section };
          parts.push(current);
        }
        if (current.body.length && gap > lineHeight * 0.9) current.body.push('');
        current.body.push(text);
      }
      lastBold = !!row.bold;
    });
  }
  const questions = parts
    // Text above the first bold row is kept only when it is more than a stray line or two of the page's header.
    .filter((p) => p.head.length || p.body.filter(Boolean).length >= 3)
    .map((p): OcrQuestion => {
      let head = p.head.join(' ').replace(/\s+/g, ' ').trim();
      let number = '';
      const numbered = ENGLISH_NUMBER.exec(head);
      if (numbered) {
        number = numbered[1];
        head = numbered[2].trim();
      }
      let marks = '';
      const found = head ? englishMarks(head) : null;
      if (found) {
        marks = found.marks;
        head = found.rest;
      }
      const body = p.body.join('\n').replace(/^\n+|\n+$/g, '');
      return {
        id: newId(), number, marks, section: p.section,
        text: [head, body].filter(Boolean).join('\n'),
        topic: topicOf(head || body.split('\n')[0]),
      };
    });
  return { info: { title: parts.find((p) => p.section)?.section ?? '', post: '', jobId: '', marks: '', time: '' }, questions };
}

export function extract(profile: OcrProfile, pages: { rows: OcrRow[]; width: number }[]): ExtractResult {
  switch (profile) {
    case 'govt-it':
      return extractGovtIt(pages);
    case 'english':
      return extractEnglish(pages);
  }
}

/** Questions as Govt IT written markup for the Add questions page; answers are still to be written. */
export function toMarkup(className: string, questions: OcrQuestion[]) {
  const lines = [`@class: ${className}`, '@type: লিখিত', ''];
  questions.forEach((q, i) => {
    const number = /^\d+$/.test(q.number) ? q.number : String(i + 1);
    const [first, ...rest] = q.text.trim().split('\n');
    lines.push(`${number}. ${first}`, ...rest, '');
  });
  return lines.join('\n');
}
