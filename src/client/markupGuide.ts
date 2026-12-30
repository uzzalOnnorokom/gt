import type { BankTopic, ClassNode } from '../shared/types';

// The guide an admin gives an AI model (Gemini, ChatGPT, Claude…) so that it writes questions in the markup the
// Add questions page reads (src/client/questionMarkup.ts). docs/markup-guide.md holds the same text without the
// name lists. The page's copy button adds the site's current classes, subjects, chapters and tags, because a
// question whose names do not exist on the site cannot be saved.

export const MARKUP_GUIDE = `# প্রশ্ন লেখার নিয়ম (Exam Ghor markup)

তুমি একটা প্রশ্নব্যাংকের জন্য প্রশ্ন লিখবে। নিচের নিয়ম ঠিকঠাক মানবে, কারণ লেখাটা একটা program পড়বে। শুধু প্রশ্নগুলো লেখো; শুরুতে বা শেষে কোনো ভূমিকা, শিরোনাম বা মন্তব্য লিখবে না।

## ১. শুরুতে class, subject আর অধ্যায়

সবার আগে এই লাইনগুলো লেখো। নামগুলো নিচের "সাইটে থাকা নাম" তালিকা থেকে হুবহু কপি করবে, একটা অক্ষর বা স্পেসও বদলাবে না। তালিকায় না থাকা নাম লিখবে না।

@class: Class 11
@subject: হিসাববিজ্ঞান ১ম পত্র
@chapter: ৪র্থ অধ্যায়: রেওয়ামিল (Trial Balance)

পরে অন্য অধ্যায়ের প্রশ্ন লিখতে হলে আগে একটা লাইনে শুধু --- লেখো, তারপর নতুন @chapter: লাইন। একটা প্রশ্নের ভেতরে @chapter: বা @tags: লিখলে তা শুধু সেই প্রশ্নে খাটে।

## ২. প্রতিটি প্রশ্ন

১. প্রশ্নের লেখা? (ঢাকা বোর্ড ২০২৩)
ক) প্রথম অপশন
খ) দ্বিতীয় অপশন
গ) তৃতীয় অপশন
ঘ) চতুর্থ অপশন
উত্তর: খ
ব্যাখ্যা: কেন খ সঠিক, এক বা দুই বাক্যে।

নিয়ম:
- প্রশ্ন শুরু হয় নম্বর আর দাঁড়ি দিয়ে: "১." বা "1."। প্রতিটি প্রশ্নের আগে একটা ফাঁকা লাইন রাখো।
- প্রশ্ন বাংলায় হলে অপশন ক) খ) গ) ঘ); ইংরেজিতে হলে A) B) C) D)। প্রতিটি অপশন আলাদা লাইনে।
- "উত্তর:" লাইনে শুধু সঠিক অপশনের অক্ষর লেখো (উত্তর: খ)। ইংরেজি প্রশ্নে "Answer: B"।
- "ব্যাখ্যা:" (ইংরেজিতে "Explanation:") বাধ্যতামূলক। ব্যাখ্যার পরে একটা ফাঁকা লাইন দাও।
- প্রশ্নের উৎস থাকলে প্রশ্নের শেষে বন্ধনীতে লেখো, যেমন (ঢাকা বোর্ড ২০২৩)। বোর্ডের নাম থাকলে tag নিজে থেকে বসে।
- অপশন ছাড়া প্রশ্ন লিখিত প্রশ্ন ধরা হয়; কীভাবে লিখবে, নিচের ২ক অংশে আছে।
- একই প্রশ্ন দুবার লিখবে না। প্রতিটি অপশন আলাদা হতে হবে।

## ২ক. লিখিত প্রশ্ন

যে প্রশ্নের অপশন নেই, সেটা লিখিত প্রশ্ন। ছাত্র উত্তর লেখে না, প্রশ্ন পড়ে নিজে ভাবে, তারপর উত্তর খুলে মিলিয়ে নেয়। তাই উত্তরটা পূর্ণ আর গোছানো হওয়া চাই।

৩. রেওয়ামিল কেন তৈরি করা হয়? (ঢাকা বোর্ড ২০২৩)
উত্তর:
রেওয়ামিল তৈরির প্রধান উদ্দেশ্যগুলো হলো:
- খতিয়ানের গাণিতিক শুদ্ধতা যাচাই করা
- চূড়ান্ত হিসাব তৈরির ভিত্তি পাওয়া
- ভুল খুঁজে বের করা সহজ করা
ব্যাখ্যা: ডেবিট আর ক্রেডিট উদ্বৃত্তের যোগফল সমান হলে হিসাব গাণিতিকভাবে শুদ্ধ ধরা হয়।

৪. What is normalization in a database?
Answer:
Normalization organises tables to reduce redundancy and avoid update anomalies.
1. 1NF: every column holds atomic values
2. 2NF: no partial dependency on part of a key
3. 3NF: no transitive dependency
Explanation: Remember the order 1NF → 2NF → 3NF; each step removes one kind of dependency.

নিয়ম:
- অপশন লিখবে না। "উত্তর:" (ইংরেজিতে "Answer:") লাইনে বা তার পরের লাইনগুলোতে পুরো উত্তর লেখো।
- উত্তরের ভেতরে কোনো ফাঁকা লাইন দেবে না; নতুন অনুচ্ছেদ শুধু নতুন লাইনে শুরু করো। ফাঁকা লাইন মানে প্রশ্ন শেষ।
- উত্তরে পয়েন্ট "- " দিয়ে বা ১. ২. ৩. দিয়ে লেখা যায়। টেবিল, সমীকরণ আর কোড MCQ-এর মতোই।
- উত্তরের পরে "ব্যাখ্যা:" লাইন বাধ্যতামূলক: মনে রাখার কৌশল, পরীক্ষায় নম্বর পাওয়ার মূল পয়েন্ট, বা উত্তরটা কেন এমন, এক-দুই বাক্যে। উত্তরটা আবার লিখবে না।
- উত্তর সর্বোচ্চ প্রায় ৫০০০ অক্ষর। খুব বড় প্রশ্ন ভেঙে কয়েকটা প্রশ্ন করো।
- একই লেখায় MCQ আর লিখিত প্রশ্ন মিলিয়ে লেখা যায়।

সৃজনশীল প্রশ্নের মতো ক) খ) গ) ঘ) অংশওয়ালা প্রশ্নে প্রশ্নের প্রথম লাইনের ঠিক পরে @type: লিখিত লেখো; না লিখলে ক) খ) অপশন ধরা হবে। প্রতিটা অংশের উত্তর "উত্তর:"-এর নিচে ক) খ) দিয়ে লেখো:

৫. উদ্দীপকটি পড়ে প্রশ্নগুলোর উত্তর দাও: জনাব করিম ১ জানুয়ারি ৫০,০০০ টাকা নিয়ে ব্যবসা শুরু করেন।
@type: লিখিত
ক) মূলধন কী?
খ) দুতরফা দাখিলা পদ্ধতি ব্যাখ্যা করো।
উত্তর:
ক) ব্যবসায় মালিকের বিনিয়োগ করা অর্থ বা সম্পদই মূলধন।
খ) প্রতিটি লেনদেন দুটি হিসাবে সমান অঙ্কে লেখা হয়, একটিতে ডেবিট আর অন্যটিতে ক্রেডিট; এটাই দুতরফা দাখিলা।
ব্যাখ্যা: ক জ্ঞানমূলক, খ অনুধাবনমূলক প্রশ্ন; খ-তে উদাহরণ দিলে পূর্ণ নম্বর পাওয়া সহজ।

সব প্রশ্ন লিখিত হলে শুরুর @class: লাইনগুলোর সাথে একবার @type: লিখিত লিখলেই সব প্রশ্নে খাটে।

## ৩. সমীকরণ, তালিকা আর টেবিল

প্রশ্নের লেখায়, অপশনে আর ব্যাখ্যায় এগুলো রাখা যায়; সাইট এগুলো সাজিয়ে দেখায়।

সমীকরণ: LaTeX, দুটো $ চিহ্নের ভেতরে: $\\frac{a}{b}$, $x^{2} + y^{2} = r^{2}$, $\\sqrt{2}$।
বড় সমীকরণ আলাদা লাইনে, দুই পাশে $$:
$$\\int_{0}^{1} x^{2}\\,dx = \\frac{1}{3}$$
$ চিহ্নের ঠিক ভেতরে স্পেস দেবে না ($x$ লেখো, $ x $ নয়)। টাকার চিহ্ন হিসেবে $ লিখবে না, "টাকা" বা "ডলার" লেখো।
সহজ সূত্র সাধারণ লেখাতেও চলে: x², ×, ÷, ≤, √x।

তালিকা: প্রতিটা আইটেম আলাদা লাইনে, শুরুতে "- "। ক্রমিক তালিকা হলে i. ii. iii. দিয়ে:
নিচের তথ্যগুলো লক্ষ করো:
i. রেওয়ামিল একটি বিবরণী
ii. এটি হিসাব বছরের শেষে তৈরি হয়
নিচের কোনটি সঠিক?
প্রশ্নের ভেতরে "১." বা "1." দিয়ে তালিকা লিখবে না, ওটা নতুন প্রশ্ন ধরা হয়। ক) খ) গ) ঘ) শুধু অপশনের জন্য।

টেবিল: প্রতিটা সারি | দিয়ে শুরু ও শেষ, প্রথম সারির পরে |---|---| লাইন:
| হিসাব | ডেবিট | ক্রেডিট |
|---|---|---|
| নগদ | ৫,০০০ | |
| মূলধন | | ৫,০০০ |

ব্যাখ্যার ভেতরে ফাঁকা লাইন দেবে না; টেবিল বা তালিকা ব্যাখ্যার লেখার ঠিক পরের লাইন থেকে শুরু করো।

## ৪. যা লেখা যাবে না

- $ চিহ্নের বাইরে LaTeX না: \\frac, \\times, ^{...}, _{...} সবসময় $...$-এর ভেতরে।
- # শিরোনাম না। **bold** বা *italic* দিও না, প্রশ্নে এগুলো মুছে যায়।
- "উপরের প্রশ্নে", "আগের প্রশ্নের তথ্যে" ধরনের কথা না। পরীক্ষায় প্রশ্ন এলোমেলো হয়, তাই প্রতিটি প্রশ্নে দরকারি সব তথ্য আবার লেখো।
- উত্তর সবসময় একই অক্ষরে রাখবে না; ক, খ, গ, ঘ সব জায়গায় ছড়িয়ে দাও।
- হিসাবের প্রশ্নে উত্তর নিজে আবার হিসাব করে মিলিয়ে নাও।

## ৫. কোড

প্রোগ্রামের প্রশ্নে কোড আলাদা লাইনে, ঘেরা থাকবে তিনটা backtick দিয়ে:

২. What does the following C code print?
\`\`\`
int x = 5;
printf("%d", x * 2 + 1);
\`\`\`
A) 10
B) 11
C) 12
D) 16
Answer: B
Explanation: Multiplication comes first: 5 × 2 + 1 = 11.

বাক্যের ভেতরের ছোট কোড একটা backtick দিয়ে: \`x++\`।

## ৬. Tag (ইচ্ছা করলে)

প্রশ্নের ভেতরে একটা লাইন: @tags: programming, data-structures-algorithms
শুধু নিচের তালিকার slug ব্যবহার করবে।
`;

export type GuideKind = 'mcq' | 'written';

const ONLY_MCQ = 'এই অনুরোধে শুধু MCQ লিখবে: প্রতিটি প্রশ্নে অপশন, "উত্তর:" আর "ব্যাখ্যা:" থাকবে।';
const ONLY_WRITTEN = 'এই অনুরোধে শুধু লিখিত প্রশ্ন লিখবে, কোনো অপশন দেবে না। শুরুর @class: লাইনগুলোর সাথে @type: লিখিত লাইনটাও লেখো। নিচে ২ক অংশে লিখিত প্রশ্নের নিয়ম আছে; ২ নম্বরের MCQ উদাহরণ শুধু নম্বর, উৎস আর উত্তর-ব্যাখ্যার ধরন দেখানোর জন্য।';

/** The guide for one kind of question: MCQs leave out the written section; written questions are told to use it. */
export function guideFor(kind: GuideKind) {
  const title = MARKUP_GUIDE.indexOf('\n\n') + 2;
  const intro = MARKUP_GUIDE.indexOf('\n\n', title) + 2;
  const head = MARKUP_GUIDE.slice(0, intro);
  if (kind === 'written') return `${head}${ONLY_WRITTEN}\n\n${MARKUP_GUIDE.slice(intro)}`;
  const written = MARKUP_GUIDE.indexOf('## ২ক.');
  const next = MARKUP_GUIDE.indexOf('## ৩.');
  return `${head}${ONLY_MCQ}\n\n${MARKUP_GUIDE.slice(intro, written)}${MARKUP_GUIDE.slice(next)}`;
}

/** The guide with the site's current names, which the copy button puts on the clipboard. */
export const guideWithNames = (classes: ClassNode[], topics: BankTopic[], kind: GuideKind = 'mcq') =>
  guideFor(kind) + siteNames(classes, topics);

/** The site's classes, subjects, chapters and tag slugs, for the end of a guide given to an AI tool. */
export function siteNames(classes: ClassNode[], topics: BankTopic[]) {
  const lines = ['', '## সাইটে থাকা নাম (শুধু এগুলোই ব্যবহার করবে)', ''];
  for (const k of classes) {
    lines.push(`@class: ${k.name}`);
    for (const s of k.subjects) {
      lines.push(`  @subject: ${s.name}`);
      for (const h of s.chapters) lines.push(`    @chapter: ${h.name}`);
    }
  }
  lines.push('', 'Tag-এর slug:', topics.map((t) => t.slug).sort().join(', '));
  return lines.join('\n');
}
