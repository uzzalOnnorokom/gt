// The site shows question text as it is, so LaTeX or Markdown would appear as raw symbols.
// These are the patterns scripts/add-questions.mjs checks; keep the two lists in step.
// Here they only warn, since a question may really mean to show such text (for example code).
const MARKUP: { what: string; re: RegExp }[] = [
  {
    what: 'LaTeX',
    re: /\\(?:d?frac|tfrac|text|mathrm|mathbf|times|div|cdot|cdots|ldots|approx|sqrt|left|right|sum|prod|pm|mp|leq?|geq?|neq?|infty|alpha|beta|gamma|delta|Delta|theta|lambda|mu|pi|sigma|overline|underline|quad|qquad|rightarrow|Rightarrow|implies|therefore|because|circ|%)(?![a-zA-Z])/,
  },
  { what: 'LaTeX', re: /[\^_]\{/ },
  { what: 'LaTeX', re: /\$(?!\{)[^$\n]*[\\^][^$\n]*\$/ },
  { what: 'Markdown', re: /(?:^|\s)\*\*[^*\s][^*\n]*?\*\*(?=$|[\s।,.:;!?)])/m },
  { what: 'Markdown', re: /^#{2,6}\s/m },
  { what: '^', re: /[0-9a-zA-Z)\]]\^[0-9a-zA-Z(]/ },
];

/** The suspicious snippets in these texts, each once, such as "$x^2$" or "\frac". */
export function findMarkup(texts: (string | null | undefined)[]): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of MARKUP) {
      const hit = text.match(m.re);
      if (hit) found.add(hit[0].trim());
    }
  }
  return [...found];
}
