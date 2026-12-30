import { blanksIn, type PassageKind } from '../shared/passage';
import type { ClassNode, PassageDetail, PassageInput, SubjectNode } from '../shared/types';

// English passages written as text (the Passages menu's markup), and back. A file names its class and subject
// once; each passage starts with "=== <number>":
//
//   @class: Class 11
//   @subject: English 2nd Paper
//   @chapter: Model Question 1
//
//   === 1
//   @topic: Articles
//   @marks: 5
//   Q: Fill in the blanks with articles (a/an/the) as necessary. Put a cross (x) where no article is needed.
//   P:
//   [a] Artificial Intelligence is rapidly becoming [b] integral part of our daily lives.
//   A:
//   a) x
//   b) an
//
// Q: is the instruction, P: the passage with blanks [a] [b] …, B: the words in the box (one per line, or
// "@box: a | b | c"), A: the answers (gap) or the model answer (written). A blank OCR left as "(a) -----"
// becomes [a].

export type ParsedPassage = {
  /** The line its "===" stands on, 1-based, for jumping there. */
  line: number;
  input: PassageInput;
  classLabel: string;
  subjectLabel: string;
  chapterLabel: string;
  topicLabel: string;
  /** Problems found here, before the server checks: names it does not know, answers missing. */
  problems: string[];
};

const DIRECTIVE = /^@([a-z]+)\s*:\s*(.*)$/i;
const SECTION = /^(Q|P|B|A)\s*:\s*(.*)$/;
const START = /^===\s*(\d{1,3})?\s*[.)]?\s*(.*)$/;
const ANSWER_LINE = /^\(?([a-z]{1,2}|[1-9][0-9]?)\s*[).:\]]\s*(.*)$/;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "0.5x10=5" → 5, "05" → 5, "8" → 8. */
export function marksOf(text: string): number | null {
  const t = text.replace(/[oO](?=[.\d])/g, '0').replace(/\s+/g, '');
  const split = /([\d.]+)[x×*]([\d]+)[=-]([\d.]+)/.exec(t);
  const value = split ? Number(split[3]) : /^[\d.]+$/.test(t) ? Number(t) : Number.NaN;
  return value > 0 && value <= 100 ? value : null;
}

/** OCR's blanks ("(a) --------", "-------- (a)", or dashes on a line that starts "(c)") as [a] [b] …. */
export function convertBlanks(body: string) {
  // A run of dashes; OCR may put a dot or a stray letter inside ("----=-r---"). Dots alone ("...") are not a blank.
  const DASHES = '[-_—–‒~=](?:[-_—–‒~=.…]|[a-z0-9|](?=[-_—–‒~=])){2,}';
  const labelled = body.split('\n').map((line) => {
    let out = line
      .replace(new RegExp(`\\(([a-z])\\)\\s*${DASHES}`, 'g'), '[$1]')
      .replace(new RegExp(`${DASHES}\\s*\\(([a-z])\\)`, 'g'), '[$1]');
    // Sentences "(c) The family … a day, -------- buy a …": the label starts the line and the blank is later.
    const lead = /^\s*\(([a-z])\)\s/.exec(out);
    if (lead) out = out.replace(new RegExp(DASHES, 'g'), `[${lead[1]}]`);
    return out;
  }).join('\n');
  // Blanks whose label OCR garbled ("(@) ------", "{)------") take the next letter after the blank before them.
  let last = '';
  return labelled.replace(new RegExp(`\\[([a-z])\\]|(?:[({\\[|][^\\s)\\]]{0,2}[)}\\]|]?\\s*)?${DASHES}`, 'g'), (whole, label: string | undefined) => {
    if (label) {
      last = label;
      return whole;
    }
    last = last ? String.fromCharCode(last.charCodeAt(0) + 1) : 'a';
    return `[${last}]`;
  });
}

// What an instruction asks for, to find the subject's topic it belongs to. Each topic name is read the same way,
// so "Right form of verbs" and "Fill in the gaps with the correct form of verbs" both come out as 'verbs'.
type TopicKey = { key: string; test: RegExp; name: string; kind: PassageKind };
const TOPIC_KEYS: TopicKey[] = [
  { key: 'articles', test: /\barticles?\b/i, name: 'Articles', kind: 'gap' },
  { key: 'prepositions', test: /preposition/i, name: 'Prepositions', kind: 'gap' },
  { key: 'box', test: /\bbox\b|phrase\s*\/\s*words|appropriate word/i, name: 'Appropriate words (box)', kind: 'gap' },
  { key: 'verbs', test: /form of (the )?verbs?|right form|\bverbs?\b/i, name: 'Right form of verbs', kind: 'gap' },
  { key: 'narration', test: /narrat|speech/i, name: 'Narration', kind: 'written' },
  { key: 'modifiers', test: /modifier/i, name: 'Modifiers', kind: 'gap' },
  { key: 'transformation', test: /change the sentences|as directed|transformation/i, name: 'Transformation of sentences', kind: 'written' },
  { key: 'pronoun', test: /pronoun/i, name: 'Pronoun reference', kind: 'written' },
  { key: 'connectors', test: /connector|linking words?/i, name: 'Sentence connectors', kind: 'gap' },
  { key: 'synonyms', test: /synonym|antonym/i, name: 'Synonyms and antonyms', kind: 'gap' },
  { key: 'punctuation', test: /punctuation|capitali[sz]/i, name: 'Punctuation', kind: 'written' },
  { key: 'completing', test: /complet\w* (the )?(sentences?|text)|clauses?/i, name: 'Completing sentences', kind: 'gap' },
  { key: 'suffix', test: /suffix|prefix/i, name: 'Suffixes and prefixes', kind: 'gap' },
  { key: 'tags', test: /tag questions?/i, name: 'Tag questions', kind: 'gap' },
  { key: 'letter', test: /e-?mail|letter|application/i, name: 'Letter and e-mail', kind: 'written' },
  { key: 'report', test: /\breport\b/i, name: 'Report writing', kind: 'written' },
  { key: 'dialogue', test: /dialogue/i, name: 'Dialogue', kind: 'written' },
  { key: 'story', test: /\bstory\b/i, name: 'Story', kind: 'written' },
  { key: 'summary', test: /summar/i, name: 'Summary', kind: 'written' },
  { key: 'graph', test: /graph|chart/i, name: 'Graph and chart', kind: 'written' },
  { key: 'paragraph', test: /\bparagraph\b/i, name: 'Paragraph', kind: 'written' },
  { key: 'composition', test: /composition|essay|words but|\d{3} words|reasons for your answer/i, name: 'Composition', kind: 'written' },
];
// Order matters: an instruction names its own task first ("Identify the unclear pronoun references in the following
// paragraph" is about pronouns, not a paragraph to write).
const keyOf = (text: string) => TOPIC_KEYS.find((k) => k.test.test(text)) ?? null;

/** The subject's topic an instruction is about: its name if the subject has one, else a name to make. */
export function guessTopic(instruction: string, subject: SubjectNode | undefined): { name: string; kind: PassageKind } | null {
  const found = keyOf(instruction);
  if (!found) return null;
  const topic = subject?.topics.find((t) => keyOf(t.name)?.key === found.key);
  return { name: topic?.name ?? found.name, kind: found.kind };
}

type Block = { line: number; number: string; values: Record<string, string>; sections: Record<string, string[]> };

/** Reads markup into passages, with the class, subject and topic names matched to the bank's. */
export function parsePassages(text: string, classes: ClassNode[], defaults: { classId?: number; subjectId?: number } = {}) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const head: Record<string, string> = {};
  const blocks: Block[] = [];
  let block: Block | null = null;
  let section: string | null = null;
  for (const [i, raw] of lines.entries()) {
    const line = raw.trimEnd();
    const start = START.exec(line.trim());
    if (start) {
      block = { line: i + 1, number: start[1] ?? '', values: {}, sections: {} };
      blocks.push(block);
      section = null;
      continue;
    }
    // Directives only between sections: "@" inside a passage or an answer is text.
    const directive = DIRECTIVE.exec(line.trim());
    if (directive && (!block || section === null || !line.startsWith(' '))) {
      const key = directive[1].toLowerCase();
      if (['class', 'subject', 'chapter', 'source', 'topic', 'marks', 'type', 'box', 'number'].includes(key)) {
        // @source: is another name for the paper, the chapter.
        (block ? block.values : head)[key === 'source' ? 'chapter' : key] = directive[2].trim();
        if (block) section = null;
        continue;
      }
    }
    if (!block) continue;
    const header = SECTION.exec(line);
    if (header) {
      section = header[1];
      block.sections[section] = header[2].trim() ? [header[2]] : [];
      continue;
    }
    if (section) block.sections[section].push(line);
  }

  const passages: ParsedPassage[] = blocks.map((b) => {
    const value = (key: string) => b.values[key] ?? head[key] ?? '';
    const problems: string[] = [];
    const section = (key: string) => (b.sections[key] ?? []).join('\n').replace(/^\n+|\s+$/g, '');
    const classLabel = value('class');
    const klass = classLabel ? classes.find((k) => same(k.name, classLabel)) : classes.find((k) => k.id === defaults.classId);
    if (!klass) problems.push(classLabel ? `unknown_class:${classLabel}` : 'class');
    const subjectLabel = value('subject');
    const subject = subjectLabel ? klass?.subjects.find((s) => same(s.name, subjectLabel))
      : klass?.subjects.find((s) => s.id === defaults.subjectId);
    if (klass && !subject) problems.push(subjectLabel ? `unknown_subject:${subjectLabel}` : 'subject');
    const chapterLabel = value('chapter');
    const chapter = chapterLabel ? subject?.chapters.find((h) => same(h.name, chapterLabel)) : undefined;
    if (subject && chapterLabel && !chapter) problems.push(`unknown_chapter:${chapterLabel}`);
    const instruction = section('Q');
    const topicLabel = value('topic') || (instruction ? guessTopic(instruction, subject)?.name ?? '' : '');
    const topic = topicLabel ? subject?.topics.find((t) => same(t.name, topicLabel)) : undefined;
    if (subject && topicLabel && !topic) problems.push(`unknown_topic:${topicLabel}`);

    const body = convertBlanks(section('P'));
    const typeText = value('type').toLowerCase();
    const kind: PassageKind = /written|লিখিত|self/.test(typeText) ? 'written'
      : /gap|blank|শূন্যস্থান/.test(typeText) ? 'gap'
      : blanksIn(body).length ? 'gap' : 'written';
    const answerText = section('A');
    const blanks: PassageInput['blanks'] = [];
    let answer: string | null = null;
    if (kind === 'gap') {
      const given = new Map<string, string>();
      for (const l of answerText.split('\n')) {
        const m = ANSWER_LINE.exec(l.trim());
        if (m && m[2].trim()) given.set(m[1], m[2].trim());
      }
      for (const { label } of blanksIn(body)) blanks.push({ label, answer: given.get(label) ?? '' });
      for (const label of given.keys()) if (!blanks.some((x) => x.label === label)) blanks.push({ label, answer: given.get(label)! });
    } else {
      answer = answerText || null;
    }
    const boxText = b.sections.B ? section('B') : value('box').split('|').map((x) => x.trim()).filter(Boolean).join('\n');
    const marksText = value('marks');
    const marks = marksText ? marksOf(marksText) : kind === 'gap' && blanks.length ? blanks.length * 0.5 : null;
    if (marksText && marks === null) problems.push('marks');
    const numberText = value('number') || b.number;
    return {
      line: b.line,
      classLabel: klass?.name ?? classLabel,
      subjectLabel: subject?.name ?? subjectLabel,
      chapterLabel: chapter?.name ?? chapterLabel,
      topicLabel: topic?.name ?? topicLabel,
      problems,
      input: {
        kind,
        classId: klass?.id ?? 0,
        subjectId: subject?.id ?? 0,
        chapterId: chapter?.id ?? null,
        topicId: topic?.id ?? null,
        instruction,
        body,
        box: boxText || null,
        blanks,
        answer,
        marks: marks ?? 0,
        number: /^\d{1,3}$/.test(numberText) ? Number(numberText) : null,
      },
    };
  });
  return { passages };
}

/** One passage back as markup, for editing it. */
export function passageToMarkup(p: Pick<PassageDetail, 'kind' | 'instruction' | 'body' | 'box' | 'blanks' | 'answer' | 'marks' | 'number'>
  & { className: string; subjectName: string; chapterName: string | null; topicName: string | null }, withHead = true) {
  const lines: string[] = [];
  if (withHead) lines.push(`@class: ${p.className}`, `@subject: ${p.subjectName}`, '');
  lines.push(`=== ${p.number ?? ''}`.trimEnd());
  if (p.chapterName) lines.push(`@chapter: ${p.chapterName}`);
  if (p.topicName) lines.push(`@topic: ${p.topicName}`);
  lines.push(`@type: ${p.kind}`, `@marks: ${p.marks}`, `Q: ${p.instruction}`);
  if (p.box) lines.push('B:', p.box);
  if (p.body) lines.push('P:', p.body);
  lines.push('A:');
  if (p.kind === 'gap') for (const b of p.blanks) lines.push(`${b.label}) ${b.answer}`);
  else lines.push(p.answer ?? '');
  return lines.join('\n');
}

/** Passages split out of OCR as markup, each with its topic and kind guessed from the instruction; answers to fill. */
export function ocrToPassageMarkup(className: string, subject: SubjectNode | undefined,
  questions: { number: string; text: string; marks: string; section: string }[]) {
  const lines = [`@class: ${className}`, `@subject: ${subject?.name ?? ''}`, ''];
  questions.forEach((q, i) => {
    const [instruction = '', ...rest] = q.text.trim().split('\n');
    const guess = guessTopic(instruction, subject);
    const body = convertBlanks(rest.join('\n').trim());
    const labels = blanksIn(body);
    const kind = labels.length ? 'gap' : guess?.kind ?? 'written';
    lines.push(`=== ${/^\d+$/.test(q.number) ? q.number : i + 1}`);
    if (q.section) lines.push(`@chapter: ${q.section}`);
    if (guess) lines.push(`@topic: ${guess.name}`);
    lines.push(`@type: ${kind}`);
    const marks = marksOf(q.marks);
    if (marks) lines.push(`@marks: ${marks}`);
    lines.push(`Q: ${instruction}`);
    if (body) lines.push('P:', body);
    lines.push('A:');
    if (kind === 'gap') for (const b of labels) lines.push(`${b.label}) `);
    lines.push('');
  });
  return lines.join('\n');
}

export const PASSAGE_SAMPLE = `@class: Class 11
@subject: English 2nd Paper
@chapter: Model Question 1

=== 1
@topic: Articles
@marks: 0.5x10=5
Q: Fill in the blanks in the following text with articles (a/an/the) as necessary. Put a cross (x) in the blanks that need no article.
P:
[a] Artificial Intelligence (AI) is rapidly becoming [b] integral part of our daily lives.
A:
a) x
b) an

=== 3
@topic: Appropriate words (box)
@marks: 5
Q: Complete the sentences with suitable phrases/words given in the box.
B:
what does ... look like
was born
had better
P:
(a) Daughter: Mom, [a] an ostrich [a]?
(b) Rabindranath Tagore [b] into a renowned family in Kolkata.
(c) You [c] hurry up to reach the station on time.
A:
a) what does ... look like
b) was born
c) had better

=== 4
@topic: Completing sentences
Q: Complete the sentences using suitable clauses/phrases.
P:
(a) Our parents go through a lot of hardships for us. They work hard so that [a].
A:
a) ~ we can have a better life

=== 7
@topic: Narration
@type: written
@marks: 5
Q: Change the narrative style by using indirect speeches.
P:
"Good morning, Akash. Have you finished reading the book I gave you yesterday?" said Ratan.
A:
Ratan wished Akash good morning and asked him if he had finished reading the book he had given him the day before.
`;

/** The rules an AI tool needs to write passages, with the class's subjects and topics to choose from. */
export function passageGuide(classes: ClassNode[], classId?: number, subjectId?: number) {
  const klass = classes.find((k) => k.id === classId) ?? classes[0];
  const subject = klass?.subjects.find((s) => s.id === subjectId) ?? klass?.subjects[0];
  return `# English passage markup (ExamGhor)

Write every question of an English paper (like HSC English Second Paper) in this format. Reply with the whole
result in one code block.

## Header (once, at the top)
@class: ${klass?.name ?? 'Class 11'}
@subject: ${subject?.name ?? 'English 2nd Paper'}
@chapter: Model Question 1        (the paper's name; leave out if unknown)

## Each question
=== <question number>
@topic: <one topic from the list below>
@type: gap | written
@marks: <total marks, e.g. 5 or 0.5x10=5>
Q: <the instruction, exactly as printed>
B:                     (only when the question has a box of words, one item per line)
<item>
P:
<the passage or sentences; write each blank as [a], [b], [c] …>
A:
<answers>

## Blanks and answers (@type: gap)
- Every blank in P is [a] [b] … with its letter from the paper. Keep hints after it as text: "[a] (take)".
- A: has one line per blank: "a) answer".
- More than one correct answer: separate with |   → "b) an | the"
- No article needed: x                            → "c) x"
- One blank printed in two places ("Mom, ---- an ostrich ----?"): write [a] at both places and give the
  parts with ...                                  → "a) what does ... look like"
- An open answer the student writes in their own words (clauses, completing sentences): start it with ~
  and give a good sample answer                   → "a) ~ we can have a better life"
- Marks: when left out, each blank counts 0.5.

## Written (@type: written)
For narration, transformation, pronoun reference, punctuation, e-mail/letter, report, paragraph and
composition. P: holds the text to change (leave out for composition). A: holds the full model answer.

## Topics of ${subject?.name ?? 'the subject'}
${subject?.topics.length ? subject.topics.map((t) => `- ${t.name}`).join('\n') : '- (none yet; use: Articles, Prepositions, Appropriate words (box), Completing sentences, Right form of verbs, Transformation of sentences, Narration, Pronoun reference, Modifiers, Sentence connectors, Synonyms and antonyms, Punctuation, Letter and e-mail, Report writing, Paragraph, Composition)'}

## Rules
- Copy the instruction and passage exactly; fix only OCR spelling mistakes.
- Give an answer for every blank. Answers must be correct English for HSC level.
- Do not add explanations outside the code block.

## Example
\`\`\`
${PASSAGE_SAMPLE.trim()}
\`\`\`
`;
}
