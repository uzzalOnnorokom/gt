import type { BankSource, BankTopic, ClassNode } from '../shared/types';

// The guides an admin gives an AI model (Gemini, ChatGPT, Claude…) so that it writes questions in the markup the
// Add questions page reads (src/client/questionMarkup.ts). A guide is for one kind of question (MCQ or written)
// and one profile: the academic classes (board exams, সৃজনশীল parts) or Govt IT Exam (recruitment exams, mostly
// in English, with source exam keys). Each holds only its own rules and examples; the page's class and
// MCQ / Written choices pick which is shown and copied. docs/markup-guide.md holds all four without the name lists.
// The copy button adds the chosen class's subjects, chapters, the tags (and for Govt IT the source exam keys),
// because a question whose names do not exist on the site cannot be saved.

export type GuideKind = 'mcq' | 'written';
export type GuideProfile = 'academic' | 'govt-it';

/** The guide profile of a class: Govt IT Exam has its own; every other class is academic. */
export const profileOf = (className: string | undefined): GuideProfile =>
  /govt\s*it/i.test(className ?? '') ? 'govt-it' : 'academic';

/** Where the guide's placement example points: the class chosen on the page, and one of its subjects and chapters. */
export type GuidePlace = { className: string; subjectName?: string; chapterName?: string };

const DEFAULT_PLACE: Record<GuideProfile, GuidePlace> = {
  academic: { className: 'Class 11', subjectName: 'হিসাববিজ্ঞান ১ম পত্র', chapterName: '৪র্থ অধ্যায়: রেওয়ামিল (Trial Balance)' },
  'govt-it': { className: 'Govt IT Exam', subjectName: 'Computer Networks' },
};

function intro(kind: GuideKind, profile: GuideProfile, place: GuidePlace) {
  const govt = profile === 'govt-it';
  const what = kind === 'mcq'
    ? `MCQ (বহুনির্বাচনী প্রশ্ন)${govt ? ', সরকারি ও ব্যাংকের IT নিয়োগ পরীক্ষার ধরনে' : ''}`
    : `লিখিত প্রশ্ন, উত্তরসহ${govt ? ', সরকারি ও ব্যাংকের IT নিয়োগ পরীক্ষার লিখিত অংশের ধরনে' : ''}`;
  const placement = [`@class: ${place.className}`, place.subjectName && `@subject: ${place.subjectName}`,
    place.chapterName && `@chapter: ${place.chapterName}`, kind === 'written' && '@type: লিখিত'].filter(Boolean).join('\n');
  return `# ${govt ? 'Govt IT Exam: ' : ''}${kind === 'mcq' ? 'MCQ' : 'লিখিত প্রশ্ন'} লেখার নিয়ম (Exam Ghor markup)

তুমি একটা প্রশ্নব্যাংকের জন্য ${what} লিখবে। নিচের নিয়ম ঠিকঠাক মানবে, কারণ লেখাটা একটা program পড়বে। শুধু প্রশ্নগুলো লেখো; শুরুতে বা শেষে কোনো ভূমিকা, শিরোনাম বা মন্তব্য লিখবে না।${kind === 'written' ? ' কোনো প্রশ্নে অপশন দেবে না।' : ''}${govt ? `

প্রশ্ন সাধারণত ইংরেজিতে লেখো, যেমন নিয়োগ পরীক্ষায় আসে। Bangla বিষয়ের প্রশ্ন বাংলায়। বাংলায় লিখলেও technical শব্দ (protocol, normalization, stack) ইংরেজিতে রাখো।` : ''}

## ১. শুরুতে class, subject${govt ? '' : ' আর অধ্যায়'}

সবার আগে এই লাইনগুলো লেখো। নামগুলো নিচের "সাইটে থাকা নাম" তালিকা থেকে হুবহু কপি করবে, একটা অক্ষর বা স্পেসও বদলাবে না। তালিকায় না থাকা নাম লিখবে না।

${placement}
${kind === 'written' ? '\n@type: লিখিত লাইনটা হুবহু রাখবে; এটা বলে যে সব প্রশ্ন লিখিত।\n' : ''}
${govt
    ? `অন্য subject-এর প্রশ্ন লিখতে হলে আগে একটা লাইনে শুধু --- লেখো, তারপর নতুন @subject: লাইন${kind === 'written' ? ' আর আবার @type: লিখিত' : ''}। তালিকায় subject-এর অধ্যায় থাকলে @chapter: লাইনও দিতে পারো; না থাকলে @chapter: লিখবে না।`
    : `পরে অন্য অধ্যায়ের প্রশ্ন লিখতে হলে আগে একটা লাইনে শুধু --- লেখো, তারপর নতুন @chapter: লাইন${kind === 'written' ? ' আর আবার @type: লিখিত' : ''}।`} একটা প্রশ্নের ভেতরে @chapter: বা @tags: লিখলে তা শুধু সেই প্রশ্নে খাটে।
`;
}

const SOURCE_RULE: Record<GuideProfile, string> = {
  academic: '- আমার দেওয়া প্রশ্নে উৎস থাকলে প্রশ্নের শেষে বন্ধনীতে লেখো, যেমন (ঢাকা বোর্ড ২০২৩); বোর্ডের নাম থাকলে tag নিজে থেকে বসে। আমি উৎস না দিলে লিখবে না, নিজে থেকে যোগ করবে না।',
  'govt-it': '- আমার দেওয়া প্রশ্নে কোন নিয়োগ পরীক্ষার, তা বলা থাকলে তবেই প্রশ্নের প্রথম লাইনের পরে @source: লাইনে সেই পরীক্ষার key লেখো, নিচের "উৎস পরীক্ষার key" উদাহরণের মতো। আমি না দিলে, বা সাইটের key নিশ্চিত জানা না থাকলে @source: লিখবে না; নিজে থেকে যোগ করবে না, বানিয়েও না।',
};

function mcqQuestions(profile: GuideProfile) {
  const example = profile === 'govt-it'
    ? `1. Which layer of the OSI model is responsible for routing?
@source: bangladesh-bank-assistant-programmer-2023-02-03
A) Data Link
B) Network
C) Transport
D) Session
Answer: B
Explanation: The Network layer (Layer 3) chooses paths between networks using logical (IP) addresses.`
    : `১. প্রশ্নের লেখা? (ঢাকা বোর্ড ২০২৩)
ক) প্রথম অপশন
খ) দ্বিতীয় অপশন
গ) তৃতীয় অপশন
ঘ) চতুর্থ অপশন
উত্তর: খ
ব্যাখ্যা: কেন খ সঠিক, এক বা দুই বাক্যে।`;
  return `## ২. প্রতিটি প্রশ্ন

${example}

নিয়ম:
- প্রশ্ন শুরু হয় নম্বর আর দাঁড়ি দিয়ে: "১." বা "1."। প্রতিটি প্রশ্নের আগে একটা ফাঁকা লাইন রাখো।
- ${profile === 'govt-it' ? 'ইংরেজি প্রশ্নে অপশন A) B) C) D); বাংলা প্রশ্নে ক) খ) গ) ঘ)' : 'প্রশ্ন বাংলায় হলে অপশন ক) খ) গ) ঘ); ইংরেজিতে হলে A) B) C) D)'}। প্রতিটি অপশন আলাদা লাইনে।
- "${profile === 'govt-it' ? 'Answer:' : 'উত্তর:'}" লাইনে শুধু সঠিক অপশনের অক্ষর লেখো (${profile === 'govt-it' ? 'Answer: B; বাংলা প্রশ্নে "উত্তর: খ"' : 'উত্তর: খ; ইংরেজি প্রশ্নে "Answer: B"'})।
- "${profile === 'govt-it' ? 'Explanation:' : 'ব্যাখ্যা:'}" (${profile === 'govt-it' ? 'বাংলায় "ব্যাখ্যা:"' : 'ইংরেজিতে "Explanation:"'}) বাধ্যতামূলক। ব্যাখ্যার পরে একটা ফাঁকা লাইন দাও।
${SOURCE_RULE[profile]}
- একই প্রশ্ন দুবার লিখবে না। প্রতিটি অপশন আলাদা হতে হবে।${profile === 'govt-it' ? '\n- "All of the above" বা "None of these" কম দেবে; দিলেও উত্তর সত্যিই তাই কিনা মিলিয়ে নাও।' : ''}
`;
}

function writtenQuestions(profile: GuideProfile) {
  const govt = profile === 'govt-it';
  const examples = govt
    ? `1. What is normalization? Explain 1NF, 2NF and 3NF.
@source: bangladesh-bank-assistant-programmer-2023-02-03
Answer:
Normalization organises tables to reduce redundancy and avoid insert, update and delete anomalies.
1. 1NF: every column holds atomic values and there are no repeating groups
2. 2NF: in 1NF, and no non-key column depends on only part of a composite key
3. 3NF: in 2NF, and no non-key column depends on another non-key column
Explanation: Remember the order 1NF → 2NF → 3NF; each step removes one kind of dependency.

2. Differentiate between TCP and UDP.
Answer:
| Point | TCP | UDP |
|---|---|---|
| Connection | Connection-oriented | Connectionless |
| Reliability | Guaranteed delivery, ordering | No guarantee |
| Speed | Slower | Faster |
| Use | Web, email, file transfer | Streaming, DNS, VoIP |
Explanation: A table is the quickest way to score full marks in "differentiate" questions.`
    : `১. রেওয়ামিল কেন তৈরি করা হয়? (ঢাকা বোর্ড ২০২৩)
উত্তর:
রেওয়ামিল তৈরির প্রধান উদ্দেশ্যগুলো হলো:
- খতিয়ানের গাণিতিক শুদ্ধতা যাচাই করা
- চূড়ান্ত হিসাব তৈরির ভিত্তি পাওয়া
- ভুল খুঁজে বের করা সহজ করা
ব্যাখ্যা: ডেবিট আর ক্রেডিট উদ্বৃত্তের যোগফল সমান হলে হিসাব গাণিতিকভাবে শুদ্ধ ধরা হয়।

২. What is normalization in a database?
Answer:
Normalization organises tables to reduce redundancy and avoid update anomalies.
1. 1NF: every column holds atomic values
2. 2NF: no partial dependency on part of a key
3. 3NF: no transitive dependency
Explanation: Remember the order 1NF → 2NF → 3NF; each step removes one kind of dependency.`;
  const parts = govt
    ? `একটা প্রশ্নের কয়েকটা অংশ থাকলে (a) (b) দিয়ে প্রশ্নের ভেতরে লেখো, আর প্রতিটা অংশের উত্তর "Answer:"-এর নিচে একই অক্ষর দিয়ে:

3. (a) What is a deadlock? (b) Write the four necessary conditions for it.
Answer:
(a) A deadlock is a state where each process in a set waits for a resource held by another process in the set, so none can proceed.
(b) Mutual exclusion, hold and wait, no preemption, circular wait.
Explanation: Breaking any one of the four conditions prevents deadlock.`
    : `সৃজনশীল প্রশ্নের মতো অংশওয়ালা প্রশ্নে অংশগুলো ক) খ) গ) ঘ) দিয়ে প্রশ্নের ভেতরে লেখো, আর প্রতিটা অংশের উত্তর "উত্তর:"-এর নিচে একই অক্ষর দিয়ে:

৩. উদ্দীপকটি পড়ে প্রশ্নগুলোর উত্তর দাও: জনাব করিম ১ জানুয়ারি ৫০,০০০ টাকা নিয়ে ব্যবসা শুরু করেন।
ক) মূলধন কী?
খ) দুতরফা দাখিলা পদ্ধতি ব্যাখ্যা করো।
উত্তর:
ক) ব্যবসায় মালিকের বিনিয়োগ করা অর্থ বা সম্পদই মূলধন।
খ) প্রতিটি লেনদেন দুটি হিসাবে সমান অঙ্কে লেখা হয়, একটিতে ডেবিট আর অন্যটিতে ক্রেডিট; এটাই দুতরফা দাখিলা।
ব্যাখ্যা: ক জ্ঞানমূলক, খ অনুধাবনমূলক প্রশ্ন; খ-তে উদাহরণ দিলে পূর্ণ নম্বর পাওয়া সহজ।`;
  return `## ২. প্রতিটি প্রশ্ন

ছাত্র উত্তর লেখে না: প্রশ্ন পড়ে নিজে ভাবে, তারপর উত্তর খুলে মিলিয়ে নেয়। তাই উত্তরটা পূর্ণ আর গোছানো হওয়া চাই, পরীক্ষায় পূর্ণ নম্বর পাওয়ার মতো।${govt ? ' নিয়োগ পরীক্ষার লিখিত অংশে সংজ্ঞা, পার্থক্য, ছোট program আর ছবি ছাড়া বোঝানো যায় এমন ব্যাখ্যাই বেশি আসে।' : ''}

${examples}

নিয়ম:
- প্রশ্ন শুরু হয় নম্বর আর দাঁড়ি দিয়ে: "১." বা "1."। প্রতিটি প্রশ্নের আগে একটা ফাঁকা লাইন রাখো।
- "${govt ? 'Answer:' : 'উত্তর:'}" (${govt ? 'বাংলায় "উত্তর:"' : 'ইংরেজিতে "Answer:"'}) লাইনে বা তার পরের লাইনগুলোতে পুরো উত্তর লেখো।
- উত্তরের ভেতরে কোনো ফাঁকা লাইন দেবে না; নতুন অনুচ্ছেদ শুধু নতুন লাইনে শুরু করো। ফাঁকা লাইন মানে প্রশ্ন শেষ।
- উত্তরে পয়েন্ট "- " দিয়ে বা ১. ২. ৩. দিয়ে লেখা যায়।${govt ? ' "পার্থক্য লেখো" ধরনের প্রশ্নে টেবিল দাও।' : ''}
- উত্তরের পরে "${govt ? 'Explanation:' : 'ব্যাখ্যা:'}" লাইন ইচ্ছা করলে দেবে: মনে রাখার কৌশল, পরীক্ষায় নম্বর পাওয়ার মূল পয়েন্ট, বা উত্তরটা কেন এমন, এক-দুই বাক্যে। বলার মতো কিছু না থাকলে লাইনটা বাদ দাও; উত্তরটা আবার লিখবে না। প্রশ্নের শেষে একটা ফাঁকা লাইন দাও।
- উত্তর সর্বোচ্চ প্রায় ৫০০০ অক্ষর। খুব বড় প্রশ্ন ভেঙে কয়েকটা প্রশ্ন করো।
${SOURCE_RULE[profile]}
- একই প্রশ্ন দুবার লিখবে না।

${parts}
`;
}

function formatting(kind: GuideKind, profile: GuideProfile) {
  const govt = profile === 'govt-it';
  const list = kind === 'mcq'
    ? (govt
      ? `তালিকা: প্রতিটা আইটেম আলাদা লাইনে, শুরুতে "- "। ক্রমিক তালিকা হলে i. ii. iii. দিয়ে:
Consider the following statements:
i. TCP is connection-oriented
ii. UDP guarantees delivery
Which of the statements is correct?`
      : `তালিকা: প্রতিটা আইটেম আলাদা লাইনে, শুরুতে "- "। ক্রমিক তালিকা হলে i. ii. iii. দিয়ে:
নিচের তথ্যগুলো লক্ষ করো:
i. রেওয়ামিল একটি বিবরণী
ii. এটি হিসাব বছরের শেষে তৈরি হয়
নিচের কোনটি সঠিক?`) + `
প্রশ্নের ভেতরে "১." বা "1." দিয়ে তালিকা লিখবে না, ওটা নতুন প্রশ্ন ধরা হয়। ${govt ? 'A) B) C) D)' : 'ক) খ) গ) ঘ)'} শুধু অপশনের জন্য।`
    : 'তালিকা: প্রতিটা আইটেম আলাদা লাইনে, শুরুতে "- "। প্রশ্নের লেখার ভেতরে ক্রমিক তালিকা হলে i. ii. iii. দিয়ে লেখো; "১." বা "1." দিয়ে লিখলে নতুন প্রশ্ন ধরা হয়। উত্তরের ভেতরে ১. ২. ৩. চলে।';
  const table = govt
    ? `| Layer | PDU |
|---|---|
| Transport | Segment |
| Network | Packet |`
    : `| হিসাব | ডেবিট | ক্রেডিট |
|---|---|---|
| নগদ | ৫,০০০ | |
| মূলধন | | ৫,০০০ |`;
  const code = kind === 'mcq'
    ? `২. What does the following C code print?
\`\`\`
int x = 5;
printf("%d", x * 2 + 1);
\`\`\`
A) 10
B) 11
C) 12
D) 16
Answer: B
Explanation: Multiplication comes first: 5 × 2 + 1 = 11.`
    : `৪. Write a C function that returns the factorial of n.
Answer:
\`\`\`
long factorial(int n) {
    return n <= 1 ? 1 : n * factorial(n - 1);
}
\`\`\`
- The base case n <= 1 returns 1
- Each call multiplies n by the factorial of n - 1
Explanation: Every recursive function needs a base case, or it never stops.`;
  return `## ৩. সমীকরণ, তালিকা আর টেবিল

${kind === 'mcq' ? 'প্রশ্নের লেখায়, অপশনে আর ব্যাখ্যায়' : 'প্রশ্নের লেখায়, উত্তরে আর ব্যাখ্যায়'} এগুলো রাখা যায়; সাইট এগুলো সাজিয়ে দেখায়।

সমীকরণ: LaTeX, দুটো $ চিহ্নের ভেতরে: $\\frac{a}{b}$, ${govt ? '$O(n \\log n)$, $2^{10} = 1024$' : '$x^{2} + y^{2} = r^{2}$, $\\sqrt{2}$'}।
বড় সমীকরণ আলাদা লাইনে, দুই পাশে $$:
$$${govt ? 'T(n) = 2T\\left(\\frac{n}{2}\\right) + n' : '\\int_{0}^{1} x^{2}\\,dx = \\frac{1}{3}'}$$
$ চিহ্নের ঠিক ভেতরে স্পেস দেবে না ($x$ লেখো, $ x $ নয়)। টাকার চিহ্ন হিসেবে $ লিখবে না, "টাকা" বা "ডলার" লেখো।
সহজ সূত্র সাধারণ লেখাতেও চলে: x², ×, ÷, ≤, √x।

${list}

টেবিল: প্রতিটা সারি | দিয়ে শুরু ও শেষ, প্রথম সারির পরে |---|---| লাইন:
${table}

${kind === 'mcq' ? 'ব্যাখ্যার' : 'উত্তর আর ব্যাখ্যার'} ভেতরে ফাঁকা লাইন দেবে না; টেবিল বা তালিকা লেখার ঠিক পরের লাইন থেকে শুরু করো।

## ৪. যা লেখা যাবে না

- $ চিহ্নের বাইরে LaTeX না: \\frac, \\times, ^{...}, _{...} সবসময় $...$-এর ভেতরে।
- # শিরোনাম না। **bold** বা *italic* দিও না, প্রশ্নে এগুলো মুছে যায়। কোনো শব্দে জোর দিতে হলে {b}শব্দ{/b} লেখো, কম ব্যবহার করো।
- "উপরের প্রশ্নে", "আগের প্রশ্নের তথ্যে" ধরনের কথা না। পরীক্ষায় প্রশ্ন এলোমেলো হয়, তাই প্রতিটি প্রশ্নে দরকারি সব তথ্য আবার লেখো।
${kind === 'mcq' ? `- উত্তর সবসময় একই অক্ষরে রাখবে না; ${govt ? 'A, B, C, D' : 'ক, খ, গ, ঘ'} সব জায়গায় ছড়িয়ে দাও।\n` : ''}- ${govt ? 'হিসাব, subnetting বা program-এর output-এর প্রশ্নে' : 'হিসাবের প্রশ্নে'} উত্তর নিজে আবার হিসাব করে মিলিয়ে নাও।

## ৫. কোড

প্রোগ্রামের প্রশ্নে কোড আলাদা লাইনে, ঘেরা থাকবে তিনটা backtick দিয়ে:

${code}

বাক্যের ভেতরের ছোট কোড একটা backtick দিয়ে: \`x++\`।

## ৬. Tag (ইচ্ছা করলে)

প্রশ্নের ভেতরে একটা লাইন: @tags: ${govt ? 'osi-model' : 'programming'}
নিচে কয়েকটা slug-এর উদাহরণ আছে। আমি tag দিলে তবেই @tags: লিখবে, আর শুধু সাইটে থাকা slug নিশ্চিত জানা থাকলে; আমি না দিলে @tags: লিখবে না, নিজে থেকে যোগ করবে না। tag সাইটে পরে বসানো যায়।
`;
}

/** The guide for one kind of question and profile, with only their rules and examples. */
export function guideFor(kind: GuideKind, profile: GuideProfile = 'academic', place: GuidePlace = DEFAULT_PLACE[profile]) {
  return `${intro(kind, profile, place)}\n${kind === 'mcq' ? mcqQuestions(profile) : writtenQuestions(profile)}\n${formatting(kind, profile)}`;
}

/** The example placement for a class: its name, its first subject and, for academic classes, that subject's first chapter. */
export function placeOf(klass: ClassNode | undefined, profile: GuideProfile): GuidePlace {
  if (!klass) return DEFAULT_PLACE[profile];
  const subject = klass.subjects[0];
  return { className: klass.name, subjectName: subject?.name, chapterName: profile === 'academic' ? subject?.chapters[0]?.name : undefined };
}

/** The guide with the chosen class's names (all classes when none is chosen), which the copy button puts on the clipboard. */
export function guideWithNames(classes: ClassNode[], topics: BankTopic[], kind: GuideKind = 'mcq', classId: number | null = null,
  sources: BankSource[] = []) {
  const klass = classes.find((k) => k.id === classId);
  const profile = profileOf(klass?.name);
  return guideFor(kind, profile, placeOf(klass, profile)) + siteNames(klass ? [klass] : classes, topics, profile === 'govt-it' ? sources : []);
}

/**
 * The site's classes, subjects and chapters, for the end of a guide, with two examples each of tag slugs (the most used)
 * and, when given, source exam keys (the newest): the full lists are long, and both are easy to set on the site later.
 */
export function siteNames(classes: ClassNode[], topics: BankTopic[] = [], sources: BankSource[] = []) {
  const lines = ['', '## সাইটে থাকা নাম (শুধু এগুলোই ব্যবহার করবে)', ''];
  for (const k of classes) {
    lines.push(`@class: ${k.name}`);
    for (const s of k.subjects) {
      lines.push(`  @subject: ${s.name}`);
      for (const h of s.chapters) lines.push(`    @chapter: ${h.name}`);
    }
  }
  const tags = [...topics].sort((a, b) => b.questionCount - a.questionCount).slice(0, 2);
  if (tags.length) lines.push('', `Tag-এর slug (উদাহরণ): ${tags.map((t) => t.slug).join(', ')}`);
  const exams = [...sources].sort((a, b) => b.year - a.year || a.examKey.localeCompare(b.examKey)).slice(0, 2);
  if (exams.length) {
    lines.push('', 'উৎস পরীক্ষার key (উদাহরণ, @source: লাইনে):');
    for (const s of exams) lines.push(`${s.examKey}: ${s.organization} ${s.year}, ${s.title}`);
  }
  return lines.join('\n');
}
