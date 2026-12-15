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
// Usually the page picks the class, subject, chapter and tags, given here as defaults, so AI-written markup is only
// titles and text; @ lines in the markup still win. The page sends each concept as named cells (class, subject,
// chapter, tags, title, body); the server matches the names against the site's, as it does for questions.

import type { ConceptDraftRow } from '../shared/types';

export type ParsedConcept = ConceptDraftRow & { line: number };

const DIRECTIVES: Record<string, 'class' | 'subject' | 'chapter' | 'tags'> = {
  class: 'class', 'শ্রেণি': 'class', subject: 'subject', 'বিষয়': 'subject', chapter: 'chapter', 'অধ্যায়': 'chapter',
  tags: 'tags', tag: 'tags', 'ট্যাগ': 'tags',
};

export type ConceptPlace = { class: string; subject: string; chapter: string; tags: string };

/**
 * Reads markup into concepts, placed where the page says until an @ line says otherwise.
 * Text before the first title is returned as strayLines (1-based line numbers).
 */
export function parseConcepts(text: string, place: ConceptPlace = { class: '', subject: '', chapter: '', tags: '' }):
  { concepts: ParsedConcept[]; strayLines: number[] } {
  const lines = fromAiTool(text.replace(/\r\n?/g, '\n').split('\n'));
  const shared = { ...place };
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
    if (current && /^\s*(?:```|~~~)/.test(line)) inCode = !inCode;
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

/**
 * Undoes what AI tools commonly do to the format, keeping line numbers: the whole answer wrapped in one code block
 * (the guide asks for that, so copying keeps every $, { and \), and equations in \( \) and \[ \] instead of $ signs.
 * Code blocks inside are left as they are.
 */
function fromAiTool(lines: string[]): string[] {
  const out = [...lines];
  // The guide's wrapper is four or more backticks, which some tools write as \`\`\`\`, and copying can leave as
  // only the backslashes (\\\\). What the tool says outside it ("Here is the format…", a closing note) is not part
  // of any concept, so it is blanked out.
  const marker = /^\s*(?:\\?`|\\){4,}\s*[\w-]*\s*$/;
  const wrappers = out.map((l, i) => (marker.test(l) ? i : -1)).filter((i) => i >= 0);
  if (wrappers.length >= 2) {
    const [first, last] = [wrappers[0], wrappers[wrappers.length - 1]];
    for (let i = 0; i < out.length; i++) if (i <= first || i >= last) out[i] = '';
  } else if (wrappers.length === 1) {
    // Half a wrapper: drop the marker line itself.
    out[wrappers[0]] = '';
  } else if (out.some((l) => /^\s*```\s*(?:markdown|md)\s*$/i.test(l))) {
    // The guide's ```markdown block, with the tool's own words before and after it. Inner code uses ~~~.
    const first = out.findIndex((l) => /^\s*```\s*(?:markdown|md)\s*$/i.test(l));
    let last = out.length;
    for (let i = out.length - 1; i > first; i--) {
      if (/^\s*```\s*$/.test(out[i])) {
        last = i;
        break;
      }
    }
    for (let i = 0; i < out.length; i++) if (i <= first || i >= last) out[i] = '';
  } else {
    // A plain ``` block around the whole answer.
    const filled = out.map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
    const first = filled[0];
    const last = filled[filled.length - 1];
    if (filled.length > 1 && /^\s*`{3,}\s*[\w-]*\s*$/.test(out[first]) && /^\s*`{3,}\s*$/.test(out[last])) {
      out[first] = '';
      out[last] = '';
    }
  }
  let inCode = false;
  return out.map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inCode = !inCode;
      return line;
    }
    if (inCode) return line;
    return line
      // A Markdown line break ("text\" at the end of a line) shows as a stray backslash.
      .replace(/([^\\])\\$/, '$1')
      .replace(/^\s*\\\[\s*$|^\s*\\\]\s*$/, '$$$$')
      .replace(/\\\[(.+?)\\\]/g, '$$$$$1$$$$')
      .replace(/\\\((.+?)\\\)/g, (_, tex: string) => `$${tex.trim()}$`);
  });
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

export const CONCEPT_SAMPLE = `## রেওয়ামিল কী
রেওয়ামিল হলো খতিয়ানের সব হিসাবের ডেবিট ও ক্রেডিট উদ্বৃত্তের তালিকা।
এর উদ্দেশ্য হিসাবের গাণিতিক নির্ভুলতা যাচাই করা:
$$\\sum \\text{Debit} = \\sum \\text{Credit}$$

| হিসাব | ডেবিট | ক্রেডিট |
|---|---|---|
| নগদ | ৫,০০০ | |
| মূলধন | | ৫,০০০ |

### শর্টকাট
ডেবিটের যোগফল আর ক্রেডিটের যোগফল মিলিয়ে দেখো; না মিললে খতিয়ানে ভুল আছে।

## রেওয়ামিলের সীমাবদ্ধতা
রেওয়ামিল মিলে গেলেও কিছু ভুল থেকে যেতে পারে:
- নীতিগত ভুল
- বাদ পড়ার ভুল
- পরিপূরক ভুল
`;

/**
 * Instructions to give an AI tool, so the concepts it writes paste straight into the Add concepts page. It holds no
 * names from the site, which keeps the prompt short: the page picks where the concepts go.
 */
export const CONCEPT_GUIDE = `# পরীক্ষাঘর — Concept লেখার নিয়ম

তুমি পরীক্ষার্থীদের জন্য concept (ধারণা) লিখবে: প্রতিটা একটা বিষয় সহজ ভাষায় বোঝাবে, দরকার হলে উদাহরণ, সূত্র, টেবিল বা শর্টকাট দিয়ে। ভেতরটা নিজের মতো সাজাও, শুধু নিচের ফরম্যাট মানবে। শুরুতে বা শেষে কোনো ভূমিকা বা মন্তব্য দেবে না।

1. প্রতিটা concept শুরু হয় আলাদা লাইনে "## " দিয়ে শিরোনাম লিখে। শিরোনামগুলো আলাদা আলাদা হবে।
2. শিরোনামের নিচে ব্যাখ্যা। ফাঁকা লাইন দিয়ে অনুচ্ছেদ আলাদা করা যায়।
   - তালিকা: প্রতিটা আইটেম আলাদা লাইনে "- " দিয়ে; ক্রমিক হলে "1." "2."।
   - টেবিল: প্রতিটা সারি | দিয়ে শুরু ও শেষ, প্রথম সারির পরে |---|---| লাইন।
   - সমীকরণ: LaTeX, দুটো $ চিহ্নের ভেতরে, যেমন $\\frac{2}{5}$ বা $x^{2}$; বড় সমীকরণ আলাদা লাইনে $$ ... $$।
     \\( \\) বা \\[ \\] দেবে না। $ চিহ্নের ঠিক ভেতরে স্পেস দেবে না, আর টাকার চিহ্ন হিসেবে $ লিখবে না।
     সবসময় { } দেবে: \\frac{6}{15} (\\frac615 নয়), x^{10}।
     সমীকরণের ভেতরে বাংলা শব্দ দেবে না (\\text{বাংলা} নয়); সমীকরণে শুধু সংখ্যা, অক্ষর আর চিহ্ন। কথায় সূত্র লিখতে হলে
     সাধারণ লেখায় লেখো, যেমন: ল.সা.গু = লবের ল.সা.গু ÷ হরের গ.সা.গু।
   - কোড: ~~~ লাইন দিয়ে কোড-বক্স (\`\`\` নয়, কারণ পুরো উত্তর \`\`\` code block-এর ভেতরে থাকবে); বাক্যের ভেতরের ছোট কোড
     একটা backtick দিয়ে, যেমন \`x++\`।
   - জোর দিতে **মোটা লেখা**।
3. এক বিষয় মানে একটাই concept। তার ভেতরের অংশ (ধাপ, শর্টকাট, মনে রাখার কৌশল, উদাহরণ) "### " দিয়ে ছোট শিরোনামে লেখো,
   নতুন "## " দিয়ে নয়; "## " দিলে সেটা আলাদা concept হয়ে যায়। ব্যাখ্যার ভেতরে "---" লাইন বা "@" দিয়ে শুরু লাইন দেবে না।
4. class, subject বা অধ্যায় ব্যবহারকারী বলে দিলে সবার শুরুতে এই লাইনগুলো লেখো, নাম হুবহু যেমন বলেছে:
   @class: <class>
   @subject: <subject>
   @chapter: <অধ্যায়>
   না বললে এগুলো লিখবে না; তখন সাইটে বাছা হয়। নিজে থেকে কোনো নাম বানাবে না। tag লিখবে না।
5. হিসাব থাকলে নিজে আবার মিলিয়ে নাও।
6. পুরো উত্তর একটাই markdown code block-এ দাও, যাতে লেখাটা আঁকা না হয়ে হুবহু দেখায়: প্রথম লাইনে \`\`\`markdown,
   শেষ লাইনে \`\`\`। আঁকা অবস্থা থেকে কপি করলে সমীকরণের $, { } আর \\ হারিয়ে যায়। code block-এর আগে বা পরে কিছু
   লিখবে না, আর backtick-এর আগে \\ দেবে না।
7. প্রতিটা উত্তর নতুন করে লেখো। এই কথোপকথনে আগে দেওয়া কোনো উত্তর বা লেখা আবার ব্যবহার করবে না, ঠিক করতে বললেও
   পুরোটা নিয়ম মেনে নতুন করে লেখো।
8. লেখা শেষে নিজে মিলিয়ে নাও: প্রতিটা \\frac-এ দুই জোড়া { } আছে কি না, প্রতিটা $ জোড়ায় জোড়ায় আছে কি না,
   আর একই বিষয়ের অংশগুলো একই "## "-এর নিচে "### " দিয়ে আছে কি না।

## উদাহরণ

${CONCEPT_SAMPLE}`;

/** Steps for the admin (not the AI tool), shown on the Add concepts page, so answers arrive whole. */
export const CONCEPT_AI_STEPS = [
  'প্রতিবার AI-তে নতুন chat খোলো। একই chat-এ AI আগের (ভাঙা) উত্তরটাই আবার সাজিয়ে দিতে পারে।',
  'এই পাতার "AI নির্দেশিকা কপি করো" চেপে নির্দেশিকা নতুন করে কপি করো, chat-এর শুরুতে paste করো। পুরোনো কপি রেখে দিও না।',
  'তারপর কী লিখবে বলো, যেমন: "উপরের নিয়মে ভগ্নাংশের ল.সা.গু ও গ.সা.গু নিয়ে একটা concept লেখো। ধাপ, শর্টকাট আর মনে রাখার কৌশল ### দিয়ে একই concept-এ রাখো।" class বা অধ্যায় AI-কে বলে দিতে পারো, নইলে উপরে বাছো।',
  'কপির আগে দেখো উত্তরটা ধূসর code box-এ $\\frac{6}{15}$-এর মতো লেখা হিসেবে আছে কি না। ভগ্নাংশ আঁকা দেখালে কপি কোরো না: তাতে সমীকরণের লেখা হারিয়ে যায়। AI-কে বলো "পুরো উত্তর একটা markdown code block-এ দাও"।',
  'AI-এর code block-এর কোণের "Copy" বোতাম দিয়ে কপি করো; mouse দিয়ে টেনে select কোরো না, তাতে { }, $ বা backtick হারাতে পারে।',
  'এখানে paste করে "দেখে নাও" চাপো। লাল দেখালে এই ঘরেই ঠিক করো (যেমন \\frac615 → \\frac{6}{15}), তারপর আবার দেখে নাও।',
  'AI ভুল করলে একই chat-এ ঠিক করতে বোলো না; নতুন chat খুলে আবার নির্দেশিকা দিয়ে শুরু করো।',
];
