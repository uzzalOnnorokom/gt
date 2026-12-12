// The site shows question text as it is, so LaTeX or Markdown would appear as raw symbols.
// These are the patterns scripts/add-questions.mjs checks; keep the two lists in step.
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
  { what: 'LaTeX', block: true, re: /\$(?!\{)[^$\n]*[\\^][^$\n]*\$/ },
  { what: 'Markdown', block: true, re: /(?:^|\s)\*\*[^*\s][^*\n]*?\*\*(?=$|[\s।,.:;!?)])/m },
  { what: 'Markdown', block: true, re: /^#{2,6}\s/m },
  { what: '^', block: false, re: /[0-9a-zA-Z)\]]\^[0-9a-zA-Z(]/ },
];

/** The suspicious snippets in these texts, each once, and whether any of them should stop a question. */
export function findMarkupIssues(texts: (string | null | undefined)[]): { snippets: string[]; block: boolean } {
  const found = new Set<string>();
  let block = false;
  for (const text of texts) {
    if (!text) continue;
    for (const m of MARKUP) {
      const hit = text.match(m.re);
      if (hit) {
        found.add(hit[0].trim());
        block ||= m.block;
      }
    }
  }
  return { snippets: [...found], block };
}

/** The suspicious snippets in these texts, each once, such as "$x^2$" or "\frac". */
export const findMarkup = (texts: (string | null | undefined)[]) => findMarkupIssues(texts).snippets;
