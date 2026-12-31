import { FORMAT_TAGS } from './questionText';

// The site draws $equations$, lists, tables, **bold** and {b}format tags{/b} (see questionText.tsx), but LaTeX left outside $ signs,
// or a Markdown heading, would appear as raw symbols. Code and equations are taken out before checking.
// scripts/add-questions.mjs checks the same patterns; keep the two lists in step.
// "block" patterns are never right in a question; a bare caret only warns, since C and similar code use ^ for XOR.
// The question form and import review only warn, since a question may really mean to show such text;
// the Add questions page holds back questions with a "block" pattern.
const MARKUP: { what: string; re: RegExp; block: boolean }[] = [
  {
    what: 'LaTeX',
    block: true,
    re: /\\(?:d?frac|tfrac|text|mathrm|mathbf|times|div|cdot|cdots|ldots|approx|sqrt|left|right|sum|prod|pm|mp|leq?|geq?|neq?|infty|alpha|beta|gamma|delta|Delta|theta|lambda|mu|pi|sigma|overline|underline|quad|qquad|rightarrow|Rightarrow|implies|therefore|because|circ|%)(?![a-zA-Z])/,
  },
  { what: 'LaTeX', block: true, re: /[\^_]\{/ },
  // An equation the page will not draw, such as "$ x^2 $" with spaces inside the $ signs.
  { what: 'LaTeX', block: true, re: /\$(?!\{)[^$\n]*[\\^][^$\n]*\$/ },
  { what: 'Markdown', block: true, re: /^#{2,6}\s/m },
  { what: '^', block: false, re: /[0-9a-zA-Z)\]]\^[0-9a-zA-Z(]/ },
];

/** The text without code (``` blocks and `spans`) and the equations the page draws ($$…$$, $…$, \(…\)). */
const withoutCodeAndMath = (text: string) => text
  .replace(/```[\s\S]*?(?:```|$)/g, ' ')
  .replace(/`[^`\n]*`/g, ' ')
  .replace(/\$\$[\s\S]*?\$\$/g, ' ')
  .replace(/\$(?!\s)[^$\n]*?[^\s\\$]\$(?!\d)/g, ' ')
  .replace(/\\\(.+?\\\)/g, ' ');

/** The suspicious snippets in these texts, each once, and whether any of them should stop a question. */
export function findMarkupIssues(texts: (string | null | undefined)[]): { snippets: string[]; block: boolean } {
  const found = new Set<string>();
  let block = false;
  for (const raw of texts) {
    if (!raw) continue;
    const text = withoutCodeAndMath(raw);
    for (const m of MARKUP) {
      const hit = text.match(m.re);
      if (hit) {
        found.add(hit[0].trim());
        block ||= m.block;
      }
    }
    // A format tag opened and not closed (or the other way) shows as typed; that only warns.
    for (const tag of FORMAT_TAGS) {
      const count = (s: string) => text.split(s).length - 1;
      if (count(`{${tag}}`) !== count(`{/${tag}}`)) found.add(count(`{${tag}}`) > count(`{/${tag}}`) ? `{${tag}}` : `{/${tag}}`);
    }
  }
  return { snippets: [...found], block };
}

/** The suspicious snippets in these texts, each once, such as "\frac" outside an equation. */
export const findMarkup = (texts: (string | null | undefined)[]) => findMarkupIssues(texts).snippets;
