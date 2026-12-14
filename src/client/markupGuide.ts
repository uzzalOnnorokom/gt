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
- অপশন ছাড়া প্রশ্ন লিখিত প্রশ্ন ধরা হয়; তখন "উত্তর:" লাইনে পুরো উত্তর লেখো।
- একই প্রশ্ন দুবার লিখবে না। প্রতিটি অপশন আলাদা হতে হবে।

## ৩. যা লেখা যাবে না

- কোনো LaTeX না: $...$, \\frac, \\times, ^{...}, _{...}।
- কোনো Markdown না: **bold**, *italic*, # শিরোনাম, টেবিল।
- "উপরের প্রশ্নে", "আগের প্রশ্নের তথ্যে" ধরনের কথা না। পরীক্ষায় প্রশ্ন এলোমেলো হয়, তাই প্রতিটি প্রশ্নে দরকারি সব তথ্য আবার লেখো।
- উত্তর সবসময় একই অক্ষরে রাখবে না; ক, খ, গ, ঘ সব জায়গায় ছড়িয়ে দাও।

## ৪. সূত্র আর হিসাব

সাধারণ লেখায় লেখো: x², a³, 10⁻³, a / b, (a − b) / c, ×, ÷, ≈, √x, ≤, ≥, ≠, π।
উদাহরণ: "নিট লাভ = ১,২০,০০০ − (৪০,০০০ + ৬০,০০০ − ৭,০০০) = ২৭,০০০ টাকা"।
হিসাবের প্রশ্নে উত্তর নিজে আবার হিসাব করে মিলিয়ে নাও।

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

/** The guide with the site's current names, which the copy button puts on the clipboard. */
export const guideWithNames = (classes: ClassNode[], topics: BankTopic[]) => MARKUP_GUIDE + siteNames(classes, topics);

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
