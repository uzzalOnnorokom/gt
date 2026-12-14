// Concepts written in markup, for the Add concepts page and for AI tools (see CONCEPT_GUIDE).
//
//   @class: Class 11              shared by the concepts that follow; a new class clears subject and chapter,
//   @subject: হিসাববিজ্ঞান          and a new subject clears the chapter
//   @chapter: ৪র্থ অধ্যায়: রেওয়ামিল
//   @tags: trial-balance
//
//   ## রেওয়ামিল কী                  a concept starts at a "## " line: its title
//   রেওয়ামিল হলো …                 then its text, kept as written (code fences too), up to the next
//                                    "## " line, a "---" line or an @ line
//
// The page sends each concept as named cells (class, subject, chapter, tags, title, body); the server matches
// the names against the site's, as it does for questions.

import type { ConceptDraftRow } from '../shared/types';

export type ParsedConcept = ConceptDraftRow & { line: number };

const DIRECTIVES: Record<string, 'class' | 'subject' | 'chapter' | 'tags'> = {
  class: 'class', 'শ্রেণি': 'class', subject: 'subject', 'বিষয়': 'subject', chapter: 'chapter', 'অধ্যায়': 'chapter',
  tags: 'tags', tag: 'tags', 'ট্যাগ': 'tags',
};

/** Reads markup into concepts. Text before the first title is returned as strayLines (1-based line numbers). */
export function parseConcepts(text: string): { concepts: ParsedConcept[]; strayLines: number[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const shared = { class: '', subject: '', chapter: '', tags: '' };
  const concepts: ParsedConcept[] = [];
  const strayLines: number[] = [];
  let current: { line: number; title: string; body: string[]; place: typeof shared } | null = null;
  let inCode = false;

  const finish = () => {
    if (!current) return;
    const body = current.body.join('\n').replace(/^\n+|\s+$/g, '');
    concepts.push({
      rowNumber: concepts.length + 1,
      line: current.line,
      cells: { ...current.place, title: current.title, body },
    });
    current = null;
  };

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (current && /^\s*```/.test(line)) inCode = !inCode;
    if (current && inCode) {
      current.body.push(raw);
      return;
    }
    const heading = /^\s*##\s+(.+)$/.exec(line);
    const directive = /^\s*@\s*([^:：\s]+)\s*[:：]\s*(.*)$/.exec(line);
    const key = directive && DIRECTIVES[directive[1].toLowerCase()];
    if (heading) {
      finish();
      current = { line: i + 1, title: heading[1].replace(/^\*\*(.*)\*\*$/, '$1').trim(), body: [], place: { ...shared } };
    } else if (key) {
      finish();
      const value = directive![2].trim();
      shared[key] = value;
      if (key === 'class') shared.subject = shared.chapter = '';
      if (key === 'subject') shared.chapter = '';
    } else if (/^\s*---+\s*$/.test(line)) {
      finish();
    } else if (current) {
      current.body.push(raw);
    } else if (line.trim()) {
      strayLines.push(i + 1);
    }
  });
  finish();
  return { concepts, strayLines };
}

/** The markup for one concept, as the form would write it. */
export function conceptToMarkup(cells: Record<string, string>) {
  const lines: string[] = [];
  if (cells.class) lines.push(`@class: ${cells.class}`);
  if (cells.subject) lines.push(`@subject: ${cells.subject}`);
  if (cells.chapter) lines.push(`@chapter: ${cells.chapter}`);
  if (cells.tags) lines.push(`@tags: ${cells.tags}`);
  return [...lines, '', `## ${cells.title}`, cells.body, ''].join('\n');
}

export const CONCEPT_SAMPLE = `@class: Class 11
@subject: হিসাববিজ্ঞান
@chapter: ৪র্থ অধ্যায়: রেওয়ামিল (Trial Balance)

## রেওয়ামিল কী
রেওয়ামিল হলো খতিয়ানের সব হিসাবের ডেবিট ও ক্রেডিট উদ্বৃত্তের তালিকা।
এর উদ্দেশ্য হিসাবের গাণিতিক নির্ভুলতা যাচাই করা।

## রেওয়ামিলের সীমাবদ্ধতা
রেওয়ামিল মিলে গেলেও কিছু ভুল থেকে যেতে পারে:
- নীতিগত ভুল
- বাদ পড়ার ভুল
- পরিপূরক ভুল
`;

/** Instructions to give an AI tool, so the concepts it writes paste straight into the Add concepts page. */
export const CONCEPT_GUIDE = `# পরীক্ষাঘর — Concept লেখার নিয়ম

তুমি পরীক্ষার্থীদের জন্য ছোট ছোট concept (ধারণা) লিখবে। প্রতিটা concept একটা বিষয় সহজ ভাষায় বোঝাবে।
নিচের ফরম্যাটে লিখবে, এর বাইরে কোনো ভূমিকা বা শেষের মন্তব্য দেবে না।

## ফরম্যাট

1. শুরুতে জায়গা ঠিক করো, প্রতিটা নিজের লাইনে:
   @class: <class-এর নাম>
   @subject: <subject-এর নাম>      (ঐচ্ছিক)
   @chapter: <অধ্যায়ের নাম>         (ঐচ্ছিক; subject ছাড়া দেওয়া যাবে না)
   @tags: <tag-slug>, <tag-slug>     (ঐচ্ছিক)
   এগুলো পরের সব concept-এ খাটে, যতক্ষণ না আবার বদলাও।
2. প্রতিটা concept শুরু হয় "## " দিয়ে শিরোনাম লিখে। একই class-এ দুটো concept-এর শিরোনাম এক হবে না।
3. শিরোনামের নিচে ব্যাখ্যা। সাধারণ লেখা, "- " দিয়ে তালিকা, আর কোড হলে \`\`\` দিয়ে কোড-বক্স।
4. LaTeX ($x^2$) বা **মোটা লেখা** দেবে না; সাইট এগুলো যেমন আছে তেমন দেখায়। সূত্র সাধারণ লেখায় লেখো: x², a/b, √x।
5. নাম হুবহু নিচের তালিকা থেকে নেবে। তালিকায় নেই এমন class, subject, অধ্যায় বা tag বানাবে না।

## উদাহরণ

${CONCEPT_SAMPLE}`;
