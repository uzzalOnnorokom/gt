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
//   E:
//   a) "Artificial Intelligence" এখানে general sense-এ, তাই কোনো article লাগবে না।
//   vowel sound-এর আগে an বসে।
//
// Q: is the instruction, P: the passage with blanks [a] [b] …, B: the words in the box (one per line, or
// "@box: a | b | c"), A: the answers (gap) or the model answer (written), E: the explanation, optional: in a gap
// passage a line "a) …" explains that blank, and the other lines explain the whole passage. Explanations are in
// Bangla with the English keywords kept, so students follow them easily. A blank OCR left as
// "(a) -----" becomes [a].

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
const SECTION = /^(Q|P|B|A|E)\s*:\s*(.*)$/;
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

// A line that starts on its own even inside a passage: a numbered sentence ("(a) …", "b) …") or a speaker
// ("Father : …", "Mom: …").
const OWN_LINE = /^\s*(?:\(?[a-z]{1,2}\)|\(?[ivx]{1,4}\)|[A-Z][A-Za-z .']{0,24}\s:|[A-Z][a-z]{1,15}:\s)/;

/**
 * A passage as paragraphs: printed (or OCR) line breaks inside a sentence are joined, so the text flows as it
 * would on paper. A blank line still starts a new paragraph, and numbered sentences and speakers keep their own
 * lines. A word or a blank's dashes broken at a line's end ("self-" / "control") join without a space.
 */
export function joinLines(body: string) {
  const out: string[] = [];
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const last = out.length - 1;
    if (!line) {
      if (out.length && out[last] !== '') out.push('');
    } else if (last < 0 || out[last] === '' || OWN_LINE.test(line)) {
      out.push(line);
    } else {
      out[last] = /[A-Za-z-]-$/.test(out[last]) ? out[last] + line : `${out[last]} ${line}`;
    }
  }
  return out.join('\n').trim();
}

/** OCR's blanks ("(a) --------", "-------- (a)", or dashes on a line that starts "(c)") as [a] [b] …. */
export function convertBlanks(body: string) {
  // A run of dashes; OCR may put a dot or a stray letter inside ("----=-r---"). Dots alone ("...") are not a blank.
  const DASHES = '[-_—–‒~=](?:[-_—–‒~=.…]|[a-z0-9|](?=[-_—–‒~=])){2,}';
  // A blank's dashes broken over two printed lines ("(d) ----" / "----, it") are one blank.
  const whole = body.replace(/([-_—–]{2,})[ \t]*\n[ \t]*(?=[-_—–])/g, '$1');
  // Sentences "(c) The family … a day, -------- buy a …": the label starts the line and the blank is later, on
  // that line or on the sentence's next printed line.
  let lead: string | null = null;
  const labelled = whole.split('\n').map((line) => {
    let out = line
      .replace(new RegExp(`\\(([a-z])\\)\\s*${DASHES}`, 'g'), '[$1]')
      .replace(new RegExp(`${DASHES}\\s*\\(([a-z])\\)`, 'g'), '[$1]');
    const starts = /^\s*\(([a-z])\)\s/.exec(out);
    if (starts) lead = starts[1];
    else if (!out.trim() || /^\s*\[[a-z]\]/.test(out)) lead = null;
    if (lead) out = out.replace(new RegExp(DASHES, 'g'), `[${lead}]`);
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

/** Whether a topic's passages are blanks or written ones, by its name; null when the name says nothing. */
export const topicKindOf = (name: string) => keyOf(name)?.kind ?? null;
/** Whether a topic's passages have a box of words to place. */
export const topicHasBox = (name: string) => keyOf(name)?.key === 'box';

/** The subject's topic an instruction is about: its name if the subject has one, else a name to make. */
export function guessTopic(instruction: string, subject: SubjectNode | undefined): { name: string; kind: PassageKind } | null {
  const found = keyOf(instruction);
  if (!found) return null;
  const topic = subject?.topics.find((t) => keyOf(t.name)?.key === found.key);
  return { name: topic?.name ?? found.name, kind: found.kind };
}

type Block = { line: number; number: string; values: Record<string, string>; sections: Record<string, string[]> };

/** Reads markup into passages, with the class, subject and topic names matched to the bank's. */
export function parsePassages(text: string, classes: ClassNode[],
  defaults: { classId?: number; subjectId?: number; chapterId?: number; topicId?: number } = {}) {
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
    const chapter = chapterLabel ? subject?.chapters.find((h) => same(h.name, chapterLabel)) : subject?.chapters.find((h) => h.id === defaults.chapterId);
    if (subject && chapterLabel && !chapter) problems.push(`unknown_chapter:${chapterLabel}`);
    const instruction = section('Q');
    // Without @topic: the topic chosen on the page, else the one the instruction names.
    const topicLabel = value('topic') || subject?.topics.find((t) => t.id === defaults.topicId)?.name
      || (instruction ? guessTopic(instruction, subject)?.name ?? '' : '');
    const topic = topicLabel ? subject?.topics.find((t) => same(t.name, topicLabel)) : undefined;
    if (subject && topicLabel && !topic) problems.push(`unknown_topic:${topicLabel}`);

    const body = joinLines(convertBlanks(section('P')));
    const typeText = value('type').toLowerCase();
    const kind: PassageKind = /written|লিখিত|self/.test(typeText) ? 'written'
      : /gap|blank|শূন্যস্থান/.test(typeText) ? 'gap'
      : blanksIn(body).length ? 'gap' : 'written';
    const answerText = section('A');
    const blanks: PassageInput['blanks'] = [];
    let answer: string | null = null;
    // E: lines "a) …" explain a gap passage's blank; every other line explains the whole passage.
    const whys = new Map<string, string>();
    const general: string[] = [];
    const labelsInText = new Set(blanksIn(body).map((x) => x.label));
    for (const l of section('E').split('\n')) {
      const m = kind === 'gap' ? ANSWER_LINE.exec(l.trim()) : null;
      if (m && labelsInText.has(m[1]) && m[2].trim()) whys.set(m[1], m[2].trim());
      else general.push(l);
    }
    const explanation = general.join('\n').trim() || null;
    if (kind === 'gap') {
      const given = new Map<string, string>();
      for (const l of answerText.split('\n')) {
        const m = ANSWER_LINE.exec(l.trim());
        if (m && m[2].trim()) given.set(m[1], m[2].trim());
      }
      const blankOf = (label: string, text: string) => ({ label, answer: text, ...(whys.has(label) ? { why: whys.get(label)! } : {}) });
      for (const { label } of blanksIn(body)) blanks.push(blankOf(label, given.get(label) ?? ''));
      for (const label of given.keys()) if (!blanks.some((x) => x.label === label)) blanks.push(blankOf(label, given.get(label)!));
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
        explanation,
        marks: marks ?? 0,
        number: /^\d{1,3}$/.test(numberText) ? Number(numberText) : null,
      },
    };
  });
  return { passages };
}

/** One passage back as markup, for editing it. */
export function passageToMarkup(p: Pick<PassageDetail, 'kind' | 'instruction' | 'body' | 'box' | 'blanks' | 'answer' | 'explanation' | 'marks' | 'number'>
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
  const whys = p.blanks.filter((b) => b.why);
  if (whys.length || p.explanation) {
    lines.push('E:');
    for (const b of whys) lines.push(`${b.label}) ${b.why}`);
    if (p.explanation) lines.push(p.explanation);
  }
  return lines.join('\n');
}

/** Passages split out of OCR as markup, each with its topic and kind guessed from the instruction; answers to fill. */
export function ocrToPassageMarkup(className: string, subject: SubjectNode | undefined,
  questions: { number: string; text: string; marks: string; section: string; topic?: string }[]) {
  const lines = [`@class: ${className}`, `@subject: ${subject?.name ?? ''}`, ''];
  questions.forEach((q, i) => {
    const [instruction = '', ...rest] = q.text.trim().split('\n');
    // The topic chosen or found on the OCR tab, else the one the instruction names.
    const guess = q.topic ? { name: q.topic, kind: topicKindOf(q.topic) ?? 'written' } : guessTopic(instruction, subject);
    const body = joinLines(convertBlanks(rest.join('\n').trim()));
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
E:
a) "Artificial Intelligence" এখানে general sense-এ, তাই কোনো article লাগবে না।
b) "integral" শুরু হয়েছে vowel sound দিয়ে, তাই an।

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
E:
Greeting হয়ে যায় "wished … good morning"; yes/no question হয় "asked if …"; "yesterday" হয় "the day before"।
`;

// Each topic's own rules and example, for the guide of one topic. Gap topics share the blank rules; written ones
// share the model-answer rules.
const TOPIC_GUIDES: Record<string, { rules: string; example: string }> = {
  articles: {
    rules: `- Every blank takes a, an, the, or no article: write x for no article.
- More than one article fits: "b) a | the".`,
    example: `Q: Fill in the blanks in the following text with articles (a/an/the) as necessary. Put a cross (x) in the blanks that need no article.
P:
[a] Artificial Intelligence is rapidly becoming [b] integral part of our lives. It can solve [c] complex problem in seconds.
A:
a) x
b) an
c) a
E:
a) "Artificial Intelligence" এখানে general sense-এ, তাই কোনো article লাগবে না।
b) "integral" শুরু হয়েছে vowel sound দিয়ে, তাই an।
c) "complex problem" অনেকগুলোর একটা, নির্দিষ্ট কোনোটা না, তাই a।`,
  },
  prepositions: {
    rules: `- One preposition per blank; give every one that is correct: "g) for | to".`,
    example: `Q: Complete the text with suitable prepositions.
P:
Physical exercise is essential [a] maintaining good health. It keeps our body free [b] diseases. A lazy person easily falls a victim [c] many ailments.
A:
a) for
b) from
c) to`,
  },
  box: {
    rules: `- Put every item of the box under B:, one per line, exactly as printed.
- Each answer is one box item. A blank printed in two places ("Mom, ---- an ostrich ----?") is [a] at both
  places, and its box item is written with ... between the parts: "what does ... look like".
- Students place the box items into the blanks by clicking, so answers must be the box items as written.`,
    example: `Q: Complete the sentences with suitable phrase/words given in the box.
B:
what does ... look like
was born
had better
P:
(a) Daughter: Mom, [a] an ostrich [a]?
(b) Rabindranath Tagore [b] into a renowned family in Kolkata.
(c) The train will leave in ten minutes. We [c] hurry up.
A:
a) what does ... look like
b) was born
c) had better`,
  },
  verbs: {
    rules: `- Keep the verb in brackets after each blank as printed: "[a] (take)".
- The answer is the right form only: "a) took". Give every correct form: "g) are remembered | will be remembered".`,
    example: `Q: Read the text and fill in the gaps with the correct form of verbs as per subject and context.
P:
The Liberation War of Bangladesh [a] (take) place in 1971. The heroic sons of this soil [b] (sacrifice) their lives. A nation [c] (not prosper) if it forgets its past.
A:
a) took
b) sacrificed
c) cannot prosper | can't prosper | will not prosper`,
  },
  modifiers: {
    rules: `- Keep the direction in brackets after each blank: "[a] (Use an adjective to pre-modify the noun)".
- A blank with one right word (an article, determiner, demonstrative, possessive) gets it: "f) a".
- A blank where many words fit (adjective, adverbial, infinitive phrase) gets a sample answer with ~: "a) ~ hungry".`,
    example: `Q: Read the following text and use modifiers as directed in the blank spaces.
P:
Once upon a time a [a] (Use an adjective to pre-modify the noun) fox was roaming in search of food. In the garden the fox saw [b] (Use article to pre-modify the noun) number of grape vines. The fox licked [c] (Use possessive to pre-modify the noun) chops.
A:
a) ~ hungry
b) a
c) his`,
  },
  connectors: {
    rules: `- Several connectors usually fit, so give a sample answer with ~: "a) ~ In fact".
- Use a plain answer only where one connector is clearly the only right one.`,
    example: `Q: Use appropriate sentence connectors in the blank spaces of the following passage.
P:
Unemployment is a great curse for Bangladesh. [a], it hinders our national progress. [b], millions of educated youths are sitting idle.
A:
a) ~ In fact
b) ~ At present`,
  },
  synonyms: {
    rules: `- Put the passage in P:, then one line per word as printed, with its blank: "(a) essential (synonym): [a]".
- Many words fit, so give a sample answer with ~ and a few good choices: "a) ~ necessary / vital".`,
    example: `Q: Read the passage and then write the antonym or synonym of the words as directed below.
P:
Discipline is essential for achieving success in every sphere of life.

(a) essential (synonym): [a]
(b) success (antonym): [b]
A:
a) ~ necessary / vital / indispensable
b) ~ failure`,
  },
  completing: {
    rules: `- Each sentence on its own line, starting with its label: "(a) They work hard so that [a]."
- Open clauses get a sample answer with ~: "a) ~ they can lead a better life".
- A blank with one fixed answer (a proverb, an infinitive) gets it plainly: "g) there is a way".`,
    example: `Q: Complete the sentences using suitable clauses/phrases.
P:
(a) Our parents work hard so that [a].
(b) Always remember the proverb that where there is a will, [b].
A:
a) ~ we can lead a better life
b) there is a way`,
  },
  suffix: {
    rules: `- Keep the root word in brackets after each blank: "[a] (nation)". The answer is the changed word.`,
    example: `Q: Fill in the gaps with appropriate suffixes or prefixes of the words in brackets.
P:
Bangladesh is a [a] (develop) country. Its people are [b] (hospitality).
A:
a) developing
b) hospitable`,
  },
  tags: {
    rules: `- One tag question per blank, with its punctuation: "a) isn't he?" Give other correct forms with |.`,
    example: `Q: Add tag questions to the following sentences.
P:
(a) He is a good boy, [a]
(b) Let us go out, [b]
A:
a) isn't he? | is not he?
b) shall we?`,
  },
};

const WRITTEN_GUIDES: Record<string, { rules: string; example: string }> = {
  narration: {
    rules: `- P: holds the conversation exactly as printed. A: holds the whole text in indirect speech.`,
    example: `Q: Change the narrative style by using indirect speeches.
P:
"Good morning, Akash. Have you finished the book?" said Ratan.
A:
Ratan wished Akash good morning and asked him if he had finished the book.
E:
Greeting হয়ে যায় "wished … good morning"; yes/no question হয় "asked if …"; tense এক ধাপ পেছায়: "have finished" → "had finished"।`,
  },
  transformation: {
    rules: `- P: holds the text with each sentence's label and direction as printed: "(a) … (Positive)".
- A: gives each changed sentence on its own line with its label.`,
    example: `Q: Read the text and change the sentences as directed.
P:
(a) It is one of the most serious problems in Dhaka city. (Positive) (b) We must solve this problem. (Passive)
A:
(a) Very few problems in Dhaka city are as serious as it.
(b) This problem must be solved by us.`,
  },
  pronoun: {
    rules: `- P: holds the paragraph as printed. A: holds the whole paragraph rewritten with every pronoun clear.`,
    example: `Q: Identify the unclear pronoun references in the following paragraph. Where necessary, rewrite the sentence so that all pronoun references are clear.
P:
Mainamati is a famous historical place. They is located in Cumilla.
A:
Mainamati is a famous historical place. It is located in Cumilla.`,
  },
  punctuation: {
    rules: `- P: holds the text with its mistakes, exactly as printed. A: holds the corrected text, line for line.`,
    example: `Q: There are ten errors in the use of punctuation marks in the following text. Rewrite the text correcting the errors.
P:
Father : Its a very good step. where did you get them
A:
Father : It's a very good step. Where did you get them?`,
  },
  letter: { rules: `- No P:. A: holds a complete model e-mail or letter with its address, subject, greeting and closing.`, example: `Q: Write an e-mail to your friend about your recent tour.\nA:\nTo: friend@example.com\nSubject: My recent tour\n\nDear Rafi,\n…\nYours,\nRahim` },
  report: { rules: `- No P:. A: holds a complete model report with its title, place and date line.`, example: `Q: Write a report on a road accident.\nA:\nBus Accident Kills Five\n\nStaff Reporter, Dhaka, 12 March: …` },
  dialogue: { rules: `- No P: unless the question gives a start. A: holds a complete model dialogue, one speaker per line.`, example: `Q: Write a dialogue between two friends about the importance of reading newspapers.\nA:\nRahim : Hello Karim, how are you?\nKarim : …` },
  story: { rules: `- P: holds the beginning of the story when the question gives one. A: holds the complete model story with a title.`, example: `Q: Complete the following story.\nP:\nOnce there lived a poor woodcutter …\nA:\nThe Honest Woodcutter\n\nOnce there lived …` },
  summary: { rules: `- P: holds the passage to summarise. A: holds the model summary.`, example: `Q: Write a summary of the following passage.\nP:\n…\nA:\n…` },
  graph: { rules: `- P: describes the graph or chart in words, with its numbers. A: holds the model description.`, example: `Q: Describe the graph in at least 80 words.\nP:\nThe graph shows the number of students …\nA:\n…` },
  paragraph: { rules: `- No P:. A: holds one complete model paragraph of the asked length.`, example: `Q: Write a paragraph on the uses and abuses of Internet. Use 150 words.\nA:\nThe Internet is a global network …` },
  composition: { rules: `- No P:. A: holds a complete model composition of the asked length, with a title.`, example: `Q: Are Social Network Services expanding relationship among world people? Give reasons for your answer.\nA:\nSocial Network Services: Bringing the World Closer\n\nIn my opinion …` },
};

// How P: is laid out, the same for every topic.
const LAYOUT = `- Layout of P: a passage is written as one paragraph, as in the book; do not break its lines at the end of a
  printed line or after a blank (a blank line starts a new paragraph). Sentences numbered (a), (b) … each go on
  their own line, starting with the label; in a dialogue each speaker ("Father :") starts a new line.`;

/** The guide for one topic: its own format, rules and example, nothing about the other topics. */
function topicGuide(klass: string, subject: string, chapter: string | undefined, topic: string) {
  const key = keyOf(topic)?.key ?? '';
  const gap = TOPIC_GUIDES[key];
  const written = WRITTEN_GUIDES[key];
  const own = gap ?? written ?? { rules: '', example: '' };
  const kind = written ? 'written' : 'gap';
  const head = [`@class: ${klass}`, `@subject: ${subject}`, chapter ? `@chapter: ${chapter}` : '@chapter: Model Question 1        (the paper\'s name; leave out if unknown)']
    .join('\n');
  return `# English passage markup (ExamGhor): ${topic}

Write every "${topic}" question I give you in this format. Reply with the whole result in one code block.

## Header (once, at the top)
${head}

## Each question
=== <question number>
@topic: ${topic}
@type: ${kind}
@marks: <total marks, e.g. ${kind === 'gap' ? '0.5x10=5' : '5'}>
Q: <the instruction, exactly as printed>
${kind === 'gap' ? (key === 'box' ? 'B:\n<one box item per line>\n' : '') + 'P:\n<the text; write each blank as [a], [b], [c] … with its letter from the paper>\nA:\na) <answer>\nb) <answer>\nE:\na) <এই উত্তর কেন ঠিক, এক লাইনে, বাংলায়>\nb) <কেন>' : 'P:\n<the text to work on, when there is one>\nA:\n<the full model answer>\nE:\n<উত্তরটা কোন নিয়মে লেখা, অল্প কথায়, বাংলায়>'}

## Rules for ${topic}
${kind === 'gap' ? `- Every blank in P is [a] [b] …; A: has one line per blank, "a) answer", for every blank.
- More than one correct answer: separate them with |.
- An answer the student writes in their own words: start it with ~ and give a good sample answer.
- When @marks is left out, each blank counts 0.5.
- E: explains the answers to the student after the exam: one short line per blank, "a) why", saying which
  rule decides it. Explain every blank where a student could go wrong.
- Write E: in Bangla, and keep the grammar terms, rules, answers and quoted words in English: "b) \"integral\" শুরু হয়েছে vowel sound দিয়ে, তাই an।"
` : `- The student writes the answer on paper and marks it against your model answer, so make it complete and
  correct for HSC level.
- E: explains the answer to the student after the exam: the rules it follows, in a few short lines.
- Write E: in Bangla, and keep the grammar terms, rules, answers and quoted words in English: "Tense এক ধাপ পেছায়: have finished → had finished।"
`}${own.rules}
- Copy the instruction and text exactly; fix only OCR spelling mistakes.
${LAYOUT}
- Do not add anything outside the code block.

## Example
\`\`\`
${head.split('\n').slice(0, 2).join('\n')}

=== 1
@topic: ${topic}
@type: ${kind}
${own.example}
\`\`\`
`;
}

/**
 * The rules an AI tool needs to write passages. With a topic chosen, only that topic's format, rules and example;
 * otherwise every topic, with the subject's topics to choose from.
 */
export function passageGuide(classes: ClassNode[], classId?: number, subjectId?: number, pick: { chapterId?: number; topicId?: number } = {}) {
  const klass = classes.find((k) => k.id === classId) ?? classes[0];
  const subject = klass?.subjects.find((s) => s.id === subjectId) ?? klass?.subjects[0];
  const chapter = subject?.chapters.find((h) => h.id === pick.chapterId)?.name;
  const topic = subject?.topics.find((t) => t.id === pick.topicId)?.name;
  if (topic) return topicGuide(klass?.name ?? 'Class 11', subject?.name ?? 'English 2nd Paper', chapter, topic);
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
E:
<ব্যাখ্যা: উত্তর কেন ঠিক, বাংলায়, keyword English-এ>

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

## Explanation (E:)
Shown to the student with the answers after the exam, so they learn why.
- Write E: in Bangla, and keep the grammar terms, rules, answers and quoted words in English, so the student follows it easily.
- Gap: one short line per blank, "a) why", naming the rule that decides it → "b) "integral" শুরু হয়েছে vowel sound দিয়ে, তাই an।"
- Written: the rules the model answer follows, in a few short lines (narration's changes of tense and
  pronoun, a transformation's pattern). For e-mail, report, paragraph and composition, the points to cover.
                                                  → "Yes/no question হয় "asked if/whether" + statement-এর word order।"
- Lines in E: that do not start with a blank's letter explain the whole passage.

## Topics of ${subject?.name ?? 'the subject'}
${subject?.topics.length ? subject.topics.map((t) => `- ${t.name}`).join('\n') : '- (none yet; use: Articles, Prepositions, Appropriate words (box), Completing sentences, Right form of verbs, Transformation of sentences, Narration, Pronoun reference, Modifiers, Sentence connectors, Synonyms and antonyms, Punctuation, Letter and e-mail, Report writing, Paragraph, Composition)'}

## Rules
- Copy the instruction and passage exactly; fix only OCR spelling mistakes.
${LAYOUT}
- Give an answer for every blank. Answers must be correct English for HSC level.
- Do not add anything outside the code block.

## Example
\`\`\`
${PASSAGE_SAMPLE.trim()}
\`\`\`
`;
}
