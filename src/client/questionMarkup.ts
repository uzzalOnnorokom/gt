// Question markup: plain text an admin (or an AI given docs/markup-guide.md) writes to add many questions at once.
//
//   @class: Class 11                 ← lines starting with @ set a value. Between questions (before the first,
//   @subject: হিসাববিজ্ঞান ১ম পত্র     after ---, or after a question's closing blank line) they hold for every
//   @chapter: ৪র্থ অধ্যায়: রেওয়ামিল    question that follows; inside a question they hold for that question only
//                                    (@tags then adds to the shared tags).
//   @tags: dhaka-board
//
//   ১. রেওয়ামিল কী? (ঢাকা বোর্ড ২০২৩)  ← a question starts with its number (১. 1. 1) Q: প্রশ্ন:)
//   ক) …   খ) …   গ) …   ঘ) …        ← options: ক) or A) or (a) or a. — one per line, or several on a line
//   উত্তর: খ                          ← the answer: a letter, or the option's text; or *খ) before an option
//   ব্যাখ্যা: …                        ← the explanation; may run over several lines until a blank line
//
// A question without options is a written question; its answer may run over several lines, numbered points
// included, until the explanation or a blank line. "@type: written" (or লিখিত) keeps ক) খ) lines in its prompt,
// for questions in parts. ``` lines fence code, kept as it is. Headings (#) and ---
// end a question. Markdown bold and italics that AI tools add are removed, so their output pastes as it is.
// The result is rows of named cells, the same as an Excel row, which the server reads (src/worker/drafts.ts).

export type MarkupWarning = 'depends_on_other' | 'type_guess';

export type MarkupQuestion = {
  rowNumber: number;
  // The 1-based line where the question starts, to point the admin back to it.
  line: number;
  cells: Record<string, string>;
  warnings: MarkupWarning[];
};

export type MarkupResult = {
  questions: MarkupQuestion[];
  // Lines that belong to no question and were left out, such as an introduction.
  strayLines: number[];
};

const DIRECTIVES: Record<string, string> = {
  class: 'class', 'শ্রেণি': 'class', 'শ্রেণী': 'class', 'ক্লাস': 'class',
  subject: 'subject', 'বিষয়': 'subject',
  chapter: 'chapter', 'অধ্যায়': 'chapter',
  tags: 'tags', tag: 'tags', 'ট্যাগ': 'tags',
  source: 'source_exam', source_exam: 'source_exam', 'উৎস': 'source_exam',
  source_url: 'source_url', locator: 'locator',
  origin: 'answer_origin', answer_origin: 'answer_origin',
  answer_source_url: 'answer_source_url',
  type: 'type', 'ধরন': 'type',
};

// Board names in a question's source, "(ঢাকা বোর্ড ২০২৩)", become the board's tag.
const BOARDS: [string, string][] = [
  ['ঢাকা', 'dhaka-board'], ['রাজশাহী', 'rajshahi-board'], ['কুমিল্লা', 'cumilla-board'], ['যশোর', 'jashore-board'],
  ['চট্টগ্রাম', 'chattogram-board'], ['সিলেট', 'sylhet-board'], ['বরিশাল', 'barishal-board'],
  ['দিনাজপুর', 'dinajpur-board'], ['ময়মনসিংহ', 'mymensingh-board'], ['সকল', 'all-boards'],
];

const LATIN = 'abcdefgh';
const BANGLA = 'কখগঘঙচছজ';
const LABEL = '[a-hA-Hক-জ]';
const labelIndex = (label: string) => {
  const lower = label.toLowerCase();
  return LATIN.includes(lower) ? LATIN.indexOf(lower) : BANGLA.indexOf(label);
};

const QUESTION_START = /^\s*(?:(?:Q|প্রশ্ন)\s*[0-9০-৯]*\s*[:.)।ঃ]\s*|[0-9০-৯]{1,4}\s*[.)।]\s+)(.*)$/iu;
const OPTION = new RegExp(`^\\s*(\\*)?\\s*[([]?(${LABEL})[)\\].:]\\s*(.+)$`, 'u');
// Several options on one line: "A) 0  B) 1  *C) Error  D) 2". Only ) or ] separate them here.
const INLINE_OPTION = new RegExp(`(^|\\s)(\\*?)[([]?(${LABEL})[)\\]]\\s*`, 'gu');
const ANSWER = /^\s*(?:সঠিক\s*উত্তর|উত্তর|উঃ|ans(?:wer)?|correct(?:\s+answer)?)\s*[:：ঃ]\s*(.*)$/iu;
const EXPLANATION = /^\s*(?:ব্যাখ্যা|সমাধান|explanation|exp|solution)\s*[:：ঃ]\s*(.*)$/iu;
const DIRECTIVE = /^\s*@([^:：]+?)\s*[:：]\s*(.*)$/u;
const SEPARATOR = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/;
const HEADING = /^\s*#{1,6}\s/;
const FENCE = /^\s*```/;
const DEPENDS = /উপরের|উপরোক্ত|পূর্ববর্তী প্রশ্ন|আগের প্রশ্ন|প্রশ্ন\s*[০-৯0-9]+\s*(?:ও|এর|-এর|\))|above question|previous question|question\s+\d+\s*\)/iu;

/** Removes the Markdown emphasis AI tools add: **bold**, *italic*, _italic_. Leaves C's **p and a * b alone. */
export function stripEmphasis(line: string) {
  return line
    .replace(/(^|[\s(“"'])\*\*(?=\S)(.+?)(?<=\S)\*\*(?=$|[\s).,।:;!?”"'])/gu, '$1$2')
    .replace(/(^|[\s(“"'])\*(?=[^\s*])([^*\n]*?)(?<=[^\s*])\*(?=$|[\s).,।:;!?”"'])/gu, '$1$2')
    .replace(/(^|\s)_(?=\S)([^_\n]*?)(?<=\S)_(?=$|[\s).,।:;!?])/gu, '$1$2');
}

type Building = {
  line: number;
  prompt: string[];
  options: { label: string; text: string }[];
  marked: number;
  answer: string[];
  explanation: string[];
  settings: Record<string, string>;
  tags: string[];
  // Where plain lines go next.
  mode: 'prompt' | 'options' | 'answer' | 'explanation' | 'closed';
  // The field a ``` block is being written into.
  fence: 'prompt' | 'answer' | 'explanation' | null;
  /** A written answer a blank line paused: a line that is not a new question, a setting or the explanation goes on with it. */
  reopen: boolean;
};

// Points written with * or • (as AI tools often do) are points written with -.
const bullet = (line: string) => line.replace(/^(\s*)[*•]\s+/u, '$1- ');

const trimLines = (lines: string[]) => {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end).join('\n');
};

const splitTags = (value: string) => value.split(/[,;|]/).map((t) => t.trim()).filter(Boolean);

const isWritten = (type: string | undefined) => ['written', 'w', 'লিখিত'].includes((type ?? '').trim().toLowerCase());

/**
 * type: 'written' reads every question as written unless it says otherwise (the page's Written choice).
 * className: the class chosen on the page, for questions whose text names none.
 */
export function parseMarkup(text: string, options: { type?: 'written'; className?: string } = {}): MarkupResult {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const shared: Record<string, string> = {
    ...(options.className ? { class: options.className } : {}),
    ...(options.type ? { type: options.type } : {}),
  };
  let sharedTags: string[] = [];
  const questions: MarkupQuestion[] = [];
  const strayLines: number[] = [];
  let current: Building | null = null;

  const finish = () => {
    if (!current) return;
    const q = current;
    current = null;
    const prompt = trimLines(q.prompt);
    if (!prompt && !q.options.length) return;
    // A question that names its own class or subject does not take the shared subject or chapter under it.
    const inherited = { ...shared };
    if (q.settings.class) delete inherited.subject;
    if (q.settings.class || q.settings.subject) delete inherited.chapter;
    const settings = { ...inherited, ...q.settings };
    const cells: Record<string, string> = {};
    for (const key of ['class', 'subject', 'chapter', 'source_exam', 'source_url', 'locator', 'answer_origin', 'answer_source_url', 'type']) {
      if (settings[key]) cells[key] = settings[key];
    }
    cells.question = prompt;
    q.options.forEach((o, i) => {
      cells[`option_${LATIN[i]}`] = o.text;
    });

    // The answer as the option's own text, so the server compares texts; a letter is looked up by its label.
    let answer = trimLines(q.answer);
    if (q.options.length) {
      const letter = new RegExp(`^[([]?(${LABEL})(?:[)\\].:]|$)\\s*`, 'u').exec(answer);
      if (letter) {
        const byLabel = q.options.find((o) => o.label === letter[1] || o.label.toLowerCase() === letter[1].toLowerCase());
        const index = labelIndex(letter[1]);
        const option = byLabel ?? (index >= 0 ? q.options[index] : undefined);
        if (option) answer = option.text;
      }
      if (!answer && q.marked >= 0) answer = q.options[q.marked].text;
    }
    if (answer) cells.answer = answer;
    const explanation = trimLines(q.explanation);
    if (explanation) cells.explanation = explanation;

    const tags = [...sharedTags, ...q.tags];
    const board = /\(([^()]*বোর্ড[^()]*)\)\s*$/u.exec(prompt);
    if (board) {
      const found = BOARDS.find(([name]) => board[1].includes(name));
      if (found) tags.push(found[1]);
    }
    if (tags.length) cells.tags = [...new Set(tags)].join(', ');

    const warnings: MarkupWarning[] = [];
    if (DEPENDS.test(prompt)) warnings.push('depends_on_other');
    questions.push({ rowNumber: questions.length + 1, line: q.line, cells, warnings });
  };

  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const q = current as Building | null;

    // Code fences keep everything inside as it is, in the field they started in.
    if (q?.fence) {
      q[q.fence].push(raw);
      if (FENCE.test(raw)) q.fence = null;
      return;
    }
    if (FENCE.test(raw)) {
      if (!q) {
        strayLines.push(lineNo);
        return;
      }
      // Code in a written answer (no options yet) stays in the answer, also after a blank line in it.
      if (q.mode === 'closed' && q.reopen) {
        q.answer.push('');
        q.mode = 'answer';
        q.reopen = false;
      }
      q.fence = q.mode === 'explanation' ? 'explanation' : q.mode === 'answer' && !q.options.length ? 'answer' : 'prompt';
      if (q.fence === 'prompt') q.mode = 'prompt';
      q[q.fence].push(raw);
      return;
    }

    const directive = DIRECTIVE.exec(raw);
    // A question that has ended (its answer or explanation followed by a blank line) takes no more settings:
    // @ lines after it are shared by the questions that follow, as after ---.
    if (directive && q?.mode === 'closed') finish();
    if (directive) {
      const q = current as Building | null;
      const key = DIRECTIVES[directive[1].normalize('NFC').trim().toLowerCase()];
      const value = stripEmphasis(directive[2]).trim();
      if (!key) {
        if (!q) strayLines.push(lineNo);
        return;
      }
      if (q) {
        if (key === 'tags') q.tags.push(...splitTags(value));
        else q.settings[key] = value;
      } else if (key === 'tags') sharedTags = splitTags(value);
      else {
        // A new class starts without the old subject and chapter, and a new subject without the old chapter.
        if (key === 'class') {
          delete shared.subject;
          delete shared.chapter;
        }
        if (key === 'subject') delete shared.chapter;
        if (value) shared[key] = value;
        else delete shared[key];
      }
      return;
    }
    if (SEPARATOR.test(raw) || HEADING.test(raw)) {
      finish();
      return;
    }

    // An asterisk before an option label marks the answer; take it before removing emphasis.
    const marked = new RegExp(`^\\s*\\*\\s*[([]?${LABEL}[)\\]]`, 'u').test(raw);
    const line = stripEmphasis(raw);
    const start = QUESTION_START.exec(line);
    // A written answer's numbered points stay in the answer; the next question starts after a blank line.
    const writtenAnswer = q && q.mode === 'answer' && q.options.length === 0;
    if (start && !writtenAnswer && !(q && q.mode === 'options' && OPTION.test(line))) {
      finish();
      current = {
        line: lineNo, prompt: [start[1]], options: [], marked: -1, answer: [], explanation: [],
        settings: {}, tags: [], mode: 'prompt', fence: null, reopen: false,
      };
      return;
    }
    if (!q) {
      if (line.trim()) strayLines.push(lineNo);
      return;
    }

    const answer = ANSWER.exec(line);
    if (answer && q.mode !== 'explanation') {
      q.answer = [answer[1]];
      q.mode = 'answer';
      return;
    }
    const explanation = EXPLANATION.exec(line);
    if (explanation) {
      q.explanation = [explanation[1]];
      q.mode = 'explanation';
      return;
    }

    const written = isWritten(q.settings.type ?? shared.type);
    if (!written && (q.mode === 'prompt' || q.mode === 'options') && OPTION.test(marked ? raw.replace('*', '') : line)) {
      const inline = [...line.matchAll(INLINE_OPTION)];
      // Several labels in a row (a, b, c… or ক, খ, গ…) split the line; otherwise it is one option.
      const sequential = inline.length > 1 && inline.every((m, k) => k === 0
        || labelIndex(m[3]) === labelIndex(inline[k - 1][3]) + 1);
      if (sequential) {
        inline.forEach((m, k) => {
          const from = (m.index ?? 0) + m[0].length;
          const to = k + 1 < inline.length ? inline[k + 1].index ?? line.length : line.length;
          if (m[2] === '*' || (k === 0 && marked)) q.marked = q.options.length;
          q.options.push({ label: m[3], text: line.slice(from, to).trim() });
        });
      } else {
        const option = OPTION.exec(marked ? line.replace(/^\s*\*/, '') : line)!;
        if (marked || option[1] === '*') q.marked = q.options.length;
        q.options.push({ label: option[2], text: option[3].trim() });
      }
      q.mode = 'options';
      return;
    }

    if (!line.trim()) {
      if (q.mode === 'prompt') q.prompt.push('');
      // A blank line right after "Answer:" or "Explanation:" comes before the text, not after it.
      else if ((q.mode === 'answer' && !trimLines(q.answer)) || (q.mode === 'explanation' && !trimLines(q.explanation))) return;
      else if (q.mode === 'answer' || q.mode === 'explanation') {
        q.reopen = q.mode === 'answer' && q.options.length === 0;
        q.mode = 'closed';
      }
      return;
    }
    // A written answer in parts (code, then points) goes on after a blank line between them.
    if (q.mode === 'closed' && q.reopen) {
      q.answer.push('', bullet(line));
      q.mode = 'answer';
      q.reopen = false;
      return;
    }
    switch (q.mode) {
      case 'prompt':
        q.prompt.push(line);
        break;
      case 'options': {
        const last = q.options[q.options.length - 1];
        last.text = `${last.text} ${line.trim()}`;
        break;
      }
      case 'answer':
        q.answer.push(bullet(line));
        break;
      case 'explanation':
        q.explanation.push(bullet(line));
        break;
      default:
        strayLines.push(lineNo);
    }
  });
  finish();
  return { questions, strayLines };
}

const BANGLA_TEXT = /[ঀ-৿]/;

/** Writes questions back as markup, with shared settings first: for moving the form's questions into markup. */
export function toMarkup(rows: Record<string, string>[]) {
  const sharedKeys = ['class', 'subject', 'chapter'].filter((key) => rows.length && rows.every((r) => r[key] === rows[0][key]) && rows[0][key]);
  const out: string[] = sharedKeys.map((key) => `@${key}: ${rows[0][key]}`);
  if (out.length) out.push('');
  rows.forEach((r, i) => {
    const bangla = BANGLA_TEXT.test(r.question ?? '');
    const labels = bangla ? BANGLA : 'ABCDEFGH';
    out.push(`${bangla ? (i + 1).toLocaleString('bn-BD', { useGrouping: false }) : i + 1}. ${r.question ?? ''}`);
    for (const key of ['class', 'subject', 'chapter', 'source_exam', 'locator']) {
      if (r[key] && !sharedKeys.includes(key)) out.push(`@${key}: ${r[key]}`);
    }
    if (r.tags) out.push(`@tags: ${r.tags}`);
    const options = LATIN.split('').map((l) => r[`option_${l}`]).filter(Boolean);
    options.forEach((o, k) => out.push(`${labels[k]}) ${o}`));
    const answerIndex = options.indexOf(r.answer ?? '');
    if (answerIndex >= 0) out.push(`${bangla ? 'উত্তর' : 'Answer'}: ${labels[answerIndex]}`);
    else if (r.answer) out.push(`${bangla ? 'উত্তর' : 'Answer'}: ${r.answer}`);
    if (r.explanation) out.push(`${bangla ? 'ব্যাখ্যা' : 'Explanation'}: ${r.explanation}`);
    out.push('');
  });
  return out.join('\n');
}
