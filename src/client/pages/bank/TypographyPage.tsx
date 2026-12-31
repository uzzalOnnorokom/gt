import { useState } from 'react';
import { FormatArea } from '../../formatBar';
import { useI18n } from '../../i18n';
import { QuestionText } from '../../questionText';

// The Typography menu: every way of formatting question and concept text, each with what to type and how the site
// shows it. The examples are drawn by QuestionText itself, so this page cannot drift from what the site does.

type Rule = { title: [bn: string, en: string]; note?: [bn: string, en: string]; example: string };
type Section = { title: [bn: string, en: string]; rules: Rule[] };

const SECTIONS: Section[] = [
  {
    title: ['লেখার ধরন', 'Text styles'],
    rules: [
      { title: ['মোটা (bold)', 'Bold'], example: 'TCP একটি {b}connection-oriented{/b} protocol।' },
      { title: ['বাঁকা (italic)', 'Italic'], example: 'বৈজ্ঞানিক নাম {i}Oryza sativa{/i}।' },
      { title: ['নিচে দাগ (underline)', 'Underline'], example: 'নিচের কোনটি {u}সঠিক নয়{/u}?' },
      { title: ['হাইলাইট', 'Highlight'], example: 'মনে রাখো: {mark}Port 443 = HTTPS{/mark}' },
      {
        title: ['রং', 'Colours'],
        note: ['পাঁচটা রং আছে: red, blue, green, orange, purple। Dark mode আর PDF-এও পড়া যায়।', 'Five colours: red, blue, green, orange, purple. They stay readable in dark mode and in PDFs.'],
        example: '{red}ভুল উত্তর{/red}, {green}সঠিক উত্তর{/green}, {blue}নীল{/blue}, {orange}কমলা{/orange}, {purple}বেগুনি{/purple}',
      },
      {
        title: ['একসাথে কয়েকটা', 'Combined'],
        note: ['একটার ভেতরে আরেকটা দেওয়া যায়; যেটা পরে খুলেছো সেটা আগে বন্ধ করো।', 'Tags can sit inside each other; close the inner one first.'],
        example: '{red}{b}সাবধান:{/b} এই প্রশ্নে negative marking আছে।{/red}',
      },
    ],
  },
  {
    title: ['শিরোনাম আর তালিকা', 'Headings and lists'],
    rules: [
      {
        title: ['ছোট শিরোনাম', 'Small heading'],
        note: ['লাইনের শুরুতে ### আর একটা space। Concept-এ অংশ ভাগ করতে কাজে লাগে।', 'Start a line with ### and a space. Useful to split a concept into parts.'],
        example: '### সংজ্ঞা\nDNS নাম থেকে IP ঠিকানা বের করে।',
      },
      { title: ['বুলেট তালিকা', 'Bulleted list'], note: ['প্রতিটা লাইন "- " দিয়ে শুরু।', 'Start each line with "- ".'], example: '- HTTP: 80\n- HTTPS: 443\n- SSH: 22' },
      {
        title: ['নম্বর দেওয়া তালিকা', 'Numbered list'],
        note: ['১. 1. ক) i. — যে চিহ্ন লিখবে সেটাই দেখাবে।', '1. ১. a) i. — the marker you write is shown as written.'],
        example: '১. Physical\n২. Data Link\n৩. Network',
      },
    ],
  },
  {
    title: ['টেবিল', 'Tables'],
    rules: [
      {
        title: ['টেবিল', 'Table'],
        note: ['প্রতিটা সারি | দিয়ে শুরু ও শেষ। প্রথম সারির পরে |---|---| দিলে সেটা শিরোনাম হয়।', 'Each row starts and ends with |. A |---|---| line after the first row makes it the heading.'],
        example: '| বিষয় | TCP | UDP |\n|---|---|---|\n| সংযোগ | আছে | নেই |\n| গতি | ধীর | {b}দ্রুত{/b} |',
      },
    ],
  },
  {
    title: ['কোড আর সমীকরণ', 'Code and equations'],
    rules: [
      { title: ['বাক্যের ভেতরে কোড', 'Code in a sentence'], note: ['দুই পাশে backtick (`)।', 'Put backticks (`) around it.'], example: '`printf` ফাংশন লেখা দেখায়।' },
      {
        title: ['কোডের অংশ', 'Code block'],
        note: ['আলাদা লাইনে তিনটা backtick দিয়ে ঘেরো। ভেতরে যা লিখবে হুবহু দেখাবে, format tag-ও।', 'Fence it with three backticks on lines of their own. Everything inside shows as typed, tags too.'],
        example: '```\nint x = 5;\nprintf("%d", x++);\n```',
      },
      { title: ['বাক্যের ভেতরে সমীকরণ', 'Equation in a sentence'], note: ['$ চিহ্নের ভেতরে LaTeX।', 'LaTeX between $ signs.'], example: 'ক্ষেত্রফল $A = \\pi r^2$' },
      { title: ['আলাদা লাইনে সমীকরণ', 'Equation on its own line'], example: '$$\\frac{a}{b} + \\sqrt{x}$$' },
    ],
  },
];

const RULES: [bn: string, en: string][] = [
  ['প্রতিটা tag বন্ধ করতে হবে: {b} খুললে {/b} দিয়ে বন্ধ। বন্ধ না করলে যেমন লিখেছো তেমনই দেখাবে, আর Preview-তে সতর্কবার্তা আসবে।',
    'Close every tag: {b} needs {/b}. An unclosed tag shows as typed, and Preview warns about it.'],
  ['Markup-এ প্রশ্নের নম্বর (১.), option-এর অক্ষর (ক)) আর "উত্তর:" লেখার উপরে tag দিও না; tag দাও শুধু লেখার ভেতরে।',
    'In markup, keep tags off question numbers (1.), option letters (A)) and "Answer:"; put them only inside the text.'],
  ['প্রশ্নের markup-এ **মোটা** মুছে যায়, কারণ AI tool এটা যেখানে-সেখানে বসায়। মোটা করতে {b}…{/b} লেখো।',
    'Question markup removes **bold**, since AI tools add it everywhere. Write {b}…{/b} to make text bold.'],
  ['ফর্মে লেখার সময় লেখাটা select করে উপরের B, I, U বা রঙের বাটন চাপো; tag নিজে থেকেই বসে যাবে।',
    'In a form, select the text and press B, I, U or a colour above the fields; the tag goes in for you.'],
  ['ছবি দিতে ফর্মের "ছবি যোগ করো" বাটন ব্যবহার করো; সেটা নিজের লাইনে বসে।',
    'Add pictures with the form\'s picture button; a picture sits on a line of its own.'],
];

export function TypographyPage() {
  const { t, lang } = useI18n();
  const pick = (pair: [string, string]) => (lang === 'bn' ? pair[0] : pair[1]);
  const [trial, setTrial] = useState('');

  return (
    <section className="typography-page">
      <div className="page-head">
        <div>
          <h1>{t('navTypography')}</h1>
          <p className="muted small">{t('typographyHint')}</p>
        </div>
      </div>

      <div className="card typography-rules">
        <h2>{t('typographyRules')}</h2>
        <ul>{RULES.map((r, i) => <li key={i}>{pick(r)}</li>)}</ul>
      </div>

      {SECTIONS.map((section) => (
        <section key={section.title[1]} className="typography-section">
          <h2>{pick(section.title)}</h2>
          {section.rules.map((rule) => (
            <div key={rule.title[1]} className="card typography-rule">
              <h3>{pick(rule.title)}</h3>
              {rule.note && <p className="muted small">{pick(rule.note)}</p>}
              <div className="typography-example">
                <div>
                  <span className="muted small">{t('typographyYouType')}</span>
                  <pre className="typography-source">{rule.example}</pre>
                </div>
                <div>
                  <span className="muted small">{t('typographyShows')}</span>
                  <div className="typography-result"><QuestionText text={rule.example} /></div>
                </div>
              </div>
            </div>
          ))}
        </section>
      ))}

      <section className="typography-section">
        <h2>{t('typographyTry')}</h2>
        <div className="card typography-rule">
          <FormatArea>
            <textarea rows={5} value={trial} placeholder={t('typographyTryHint')} onChange={(e) => setTrial(e.target.value)} />
          </FormatArea>
          {trial.trim() && <div className="typography-result"><QuestionText text={trial} /></div>}
        </div>
      </section>
    </section>
  );
}
