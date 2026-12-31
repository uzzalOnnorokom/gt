import { useEffect, useState, type ReactNode } from 'react';
import { IMAGE_LINE, type ImageSize, mediaUrl } from './media';

// Question and concept text is plain text with a few simple formats:
// - Code shows as a code block when it sits on its own lines (a question like "What does this print?"
//   followed by the program), or between ``` (or ~~~) lines; `backticks` mark short code inside a sentence.
// - Lines starting with "- ", "* " or "• " are a bulleted list; "1.", "১.", "i.", "ক)" and the like keep their own
//   marker as a list item.
// - Lines starting and ending with "|" are a table; a "|---|---|" line under the first row makes it the heading.
// - $…$ inside a sentence, and $$…$$ (on its own line, or lines), are equations in LaTeX, drawn by KaTeX.
// - **bold**, and the format tags below: {b}bold{/b}, {i}italic{/i}, {u}underline{/u}, {mark}highlight{/mark} and
//   {red}…{/red} and the other colours. Question markup removes the ** that AI tools add (questionMarkup.ts), so
//   the tags are the way to format text written there. The Typography menu lists every rule (TypographyPage.tsx).
// - A "### " line is a small heading inside a concept ("## " starts a new concept, see conceptMarkup.ts).
// Nothing else is interpreted, so a line is only treated as code when it clearly is.

const BANGLA = /[ঀ-৿]/;
const CODE_START = new RegExp([
  String.raw`^\s*#\s*(include|define)\b`,
  String.raw`^\s*(int|char|float|double|long|short|void|bool|struct|unsigned|signed|const|static|auto|class|public|private)\b`,
  String.raw`^\s*(for|while|if|else|do|switch|case|default|return|break|continue)\b`,
  String.raw`^\s*(printf|scanf|puts|putchar|cout|cin|System\.out)\b`,
  // An assignment, increment or call at the start of a line: a = 5;  x++;  f(3);
  String.raw`^\s*[A-Za-z_]\w*(\[[^\]]*\])?\s*(=|\+=|-=|\*=|/=|%=|\+\+|--)`,
  String.raw`^\s*(\+\+|--)[A-Za-z_]`,
  String.raw`^\s*[A-Za-z_]\w*\(`,
].join('|'));

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const HEADING = /^\s*#{3,6}\s+(.+)$/;
// 1. 1) ১. (১) i. ii) (iv) a) ক) — a marker the writer chose, shown as written.
const NUMBERED = /^\s*(\(?(?:\d{1,3}|[০-৯]{1,3}|[ivx]{1,5}|[a-h]|[ক-ঢ])[.)])\s+(.*)$/;

/** Whether one line of a multi-line text reads as code rather than a sentence. */
function isCodeLine(raw: string) {
  if (BANGLA.test(raw)) return false;
  // A picture's line ends in "{small}", like a code block's "}", but it is a picture.
  if (IMAGE_LINE.test(raw)) return false;
  // Format tags are not code either: "…the tree T.{/b}" ends in "}" but is a sentence.
  const line = plainText(raw);
  if (!line.trim()) return false;
  // A set written in maths ("A = {1, 2, 3}", "B = {x | x > 0}") looks like an assignment, but code would quote its
  // items or end it with ";" (a Python dict "d = {'a': 1}" stays code).
  if (/^\s*[A-Za-z]\w*\s*=\s*\{[^'":;{}]*\}\s*$/.test(line)) return false;
  // Lines of a table, a list or an equation are not code, though some end in ; or { }.
  if (TABLE_ROW.test(line) || TABLE_RULE.test(line) || BULLET.test(line) || HEADING.test(line) || /^\s*\$\$/.test(line)) return false;
  if (CODE_START.test(line)) return true;
  if (/^(\s{2,}|\t)\S/.test(line)) return true;
  if (/^\s*[{}]\s*;?\s*$/.test(line)) return true;
  // Ends like a statement (";") or a block: a brace standing apart from what comes before it, as code writes it
  // ("int main() {", "x++; }"). A brace right after a word, a number or a full stop is part of the text: a set
  // ("A = {1, 2, 3}"), a tag ("…tree T.{/b}"). And not a line ending like a question or sentence.
  return (/;\s*$/.test(line) || /(^|[\s;){])[{}]\s*;?\s*$/.test(line)) && !/[?।.!]\s*$/.test(line);
}

type CodeSplit = { code: boolean; text: string };

/** Splits text into code blocks and the text between them. */
export function splitCode(text: string): CodeSplit[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // A single line is a sentence, even one with code in it; only lines of their own become blocks.
  if (lines.length === 1) return [{ code: false, text }];
  const blocks: { code: boolean; lines: string[] }[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fenced = !fenced;
      if (fenced) blocks.push({ code: true, lines: [] });
      continue;
    }
    const blank = line.trim() === '';
    const code = fenced || (!blank && isCodeLine(line));
    const last = blocks[blocks.length - 1];
    // A blank line stays with the block it is in; it ends nothing on its own.
    if (last && (blank || last.code === code) && !(fenced && !last.code)) last.lines.push(line);
    else blocks.push({ code, lines: [line] });
  }
  return blocks
    .map((b) => ({ code: b.code, text: b.code ? trimBlankLines(b.lines).join('\n') : b.lines.join('\n').trim() }))
    .filter((b) => b.text !== '');
}

const trimBlankLines = (lines: string[]) => {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start++;
  while (end > start && lines[end - 1].trim() === '') end--;
  return lines.slice(start, end);
};

export type Block =
  | { kind: 'code'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'math'; tex: string }
  | { kind: 'list'; items: { marker: string | null; text: string }[] }
  | { kind: 'table'; head: string[] | null; rows: string[][] }
  | { kind: 'image'; key: string; alt: string; size: ImageSize };

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** Splits text into blocks: code, paragraphs, lists, tables and displayed equations. */
export function textBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const part of splitCode(text)) {
    if (part.code) {
      blocks.push({ kind: 'code', text: part.text });
      continue;
    }
    const lines = part.text.split('\n');
    let paragraph: string[] = [];
    const endParagraph = () => {
      const joined = paragraph.join('\n').trim();
      if (joined) blocks.push({ kind: 'text', text: joined });
      paragraph = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // A picture: ![description](img:KEY){size} on a line of its own.
      const image = IMAGE_LINE.exec(line);
      if (image) {
        endParagraph();
        blocks.push({ kind: 'image', alt: image[1], key: image[2], size: (image[3] as ImageSize) ?? 'medium' });
        continue;
      }
      // $$ … $$ on one line, or opening a displayed equation that ends at a later $$.
      const display = /^\s*\$\$(.*)$/.exec(line);
      if (display) {
        const rest = display[1];
        const close = rest.indexOf('$$');
        let tex: string;
        if (close >= 0) tex = rest.slice(0, close);
        else {
          const body = [rest];
          while (i + 1 < lines.length && !lines[i + 1].includes('$$')) body.push(lines[++i]);
          if (i + 1 < lines.length) body.push(lines[++i].slice(0, lines[i].indexOf('$$')));
          tex = body.join('\n');
        }
        endParagraph();
        if (tex.trim()) blocks.push({ kind: 'math', tex: tex.trim() });
        continue;
      }
      if (TABLE_ROW.test(line) && i + 1 < lines.length && (TABLE_ROW.test(lines[i + 1]) || TABLE_RULE.test(lines[i + 1]))) {
        endParagraph();
        const rows: string[][] = [];
        let head: string[] | null = null;
        for (; i < lines.length && (TABLE_ROW.test(lines[i]) || TABLE_RULE.test(lines[i])); i++) {
          if (TABLE_RULE.test(lines[i])) {
            if (rows.length === 1 && !head) head = rows.pop()!;
          } else rows.push(cells(lines[i]));
        }
        i--;
        blocks.push({ kind: 'table', head, rows });
        continue;
      }
      const heading = HEADING.exec(line);
      if (heading) {
        endParagraph();
        blocks.push({ kind: 'heading', text: heading[1].replace(/^\*\*(.*)\*\*$/, '$1').trim() });
        continue;
      }
      const bullet = BULLET.exec(line);
      const numbered = bullet ? null : NUMBERED.exec(line);
      if (bullet || numbered) {
        const item = bullet ? { marker: null, text: bullet[1] } : { marker: numbered![1], text: numbered![2] };
        const last = blocks[blocks.length - 1];
        if (paragraph.length === 0 && last?.kind === 'list') last.items.push(item);
        else {
          endParagraph();
          blocks.push({ kind: 'list', items: [item] });
        }
        continue;
      }
      // A line that is not a list item ends the list, unless it is blank.
      if (line.trim() === '' && blocks[blocks.length - 1]?.kind === 'list' && paragraph.length === 0) continue;
      paragraph.push(line);
    }
    endParagraph();
  }
  return blocks;
}

// KaTeX is loaded the first time an equation is shown, so pages without one never download it.
type Katex = typeof import('katex').default;
let katex: Katex | undefined;
let loading: Promise<void> | undefined;

function useKatex() {
  const [, setLoaded] = useState(katex !== undefined);
  useEffect(() => {
    if (katex) return;
    let live = true;
    loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([module]) => {
      katex = module.default;
    });
    loading.then(() => live && setLoaded(true), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return katex;
}

/**
 * The equations in these texts that would show wrong: ones KaTeX cannot read, and fractions written without braces
 * past two digits ("\frac615" for \frac{6}{15}), which is how LaTeX looks when an AI tool's answer loses its braces.
 */
export async function brokenMath(texts: string[]): Promise<string[]> {
  const spans: string[] = [];
  for (const text of texts) {
    const plain = text.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
    const display = /\$\$([\s\S]*?)\$\$/g;
    for (let m = display.exec(plain); m; m = display.exec(plain)) spans.push(m[1]);
    const rest = plain.replace(/\$\$[\s\S]*?\$\$/g, ' ');
    const inline = /\$(?!\s)([^$\n]*?[^\s\\$])\$(?!\d)|\\\((.+?)\\\)/g;
    for (let m = inline.exec(rest); m; m = inline.exec(rest)) spans.push(m[1] ?? m[2]);
  }
  if (!spans.length) return [];
  const k = (await import('katex')).default;
  return [...new Set(spans.filter((tex) => {
    if (/\\d?frac\s*[0-9]{3,}/.test(tex)) return true;
    try {
      k.renderToString(tex, { throwOnError: true, strict: 'ignore' });
      return false;
    } catch {
      return true;
    }
  }))];
}

/** An equation in LaTeX. It shows as typed until KaTeX has loaded, and stays so if it does not parse. */
export function MathText({ tex, display = false }: { tex: string; display?: boolean }) {
  const k = useKatex();
  if (!k) return <span className={display ? 'math math-display math-raw' : 'math math-raw'}>{tex}</span>;
  // trust is off, so commands such as \href and \htmlData are refused; the output is KaTeX's own markup.
  const html = k.renderToString(tex, { displayMode: display, throwOnError: false, output: 'htmlAndMathml', trust: false });
  return <span className={display ? 'math math-display' : 'math'} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The format tags, as {tag}text{/tag}: the text styles, then the colours. */
export const FORMAT_TAGS = ['b', 'i', 'u', 'mark', 'red', 'blue', 'green', 'orange', 'purple'] as const;
export type FormatTag = (typeof FORMAT_TAGS)[number];
const TAG_NAMES = FORMAT_TAGS.join('|');

// `code`, $math$ (no space just inside the $ signs, and no digit after the closing one, so "$5 and $10" stays text),
// \( math \), **bold** and {tag}…{/tag}. A tag left open shows as typed, so the mistake can be seen.
const INLINE = new RegExp(
  String.raw`\`([^\`\n]+)\`|\$(?!\s)([^$\n]*?[^\s\\$])\$(?!\d)|\\\((.+?)\\\)|\*\*(?!\s)([^*\n]+?)\*\*`
    + String.raw`|\{(${TAG_NAMES})\}([\s\S]+?)\{\/\5\}`,
  'g',
);

/** The text with its format tags taken out, for places that show text plainly, such as a list of questions. */
export const plainText = (text: string) => text.replace(new RegExp(String.raw`\{\/?(?:${TAG_NAMES})\}`, 'g'), '');

function Formatted({ tag, children }: { tag: FormatTag; children: ReactNode }) {
  switch (tag) {
    case 'b': return <strong>{children}</strong>;
    case 'i': return <em>{children}</em>;
    case 'u': return <u className="tx-u">{children}</u>;
    case 'mark': return <mark className="tx-mark">{children}</mark>;
    default: return <span className={`tx-${tag}`}>{children}</span>;
  }
}

/** Text with `code`, $equations$, **bold** and format tags inside it. For options and other one-line text, and paragraphs. */
export function InlineText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  const re = new RegExp(INLINE);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    if (m[1] !== undefined) parts.push(<code key={m.index} className="inline-code">{m[1]}</code>);
    else if (m[2] !== undefined || m[3] !== undefined) parts.push(<MathText key={m.index} tex={m[2] ?? m[3]} />);
    // Bold and tagged text may hold `code`, an equation or another tag of its own.
    else if (m[4] !== undefined) parts.push(<strong key={m.index}><InlineText text={m[4]} /></strong>);
    else parts.push(<Formatted key={m.index} tag={m[5] as FormatTag}><InlineText text={m[6]} /></Formatted>);
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** A question's prompt or explanation, or a concept: paragraphs, code blocks, lists, tables and equations. */
export function QuestionText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className ? `question-text ${className}` : 'question-text'}>
      {textBlocks(text).map((b, i) => {
        switch (b.kind) {
          case 'code':
            return <pre key={i} className="code-block"><code>{b.text}</code></pre>;
          case 'heading':
            return <h4 key={i} className="text-heading"><InlineText text={b.text} /></h4>;
          case 'math':
            return <div key={i} className="math-block"><MathText tex={b.tex} display /></div>;
          case 'image':
            return (
              <figure key={i} className={`text-image size-${b.size}`}>
                <img src={mediaUrl(b.key)} alt={b.alt} loading="lazy" />
                {b.alt && <figcaption>{b.alt}</figcaption>}
              </figure>
            );
          case 'list':
            return (
              <ul key={i} className={b.items.some((x) => x.marker) ? 'text-list marked' : 'text-list'}>
                {b.items.map((item, j) => (
                  <li key={j}>
                    {item.marker && <span className="list-marker">{item.marker}</span>}
                    <span><InlineText text={item.text} /></span>
                  </li>
                ))}
              </ul>
            );
          case 'table':
            return (
              <div key={i} className="table-scroll">
                <table className="text-table">
                  {b.head && (
                    <thead><tr>{b.head.map((c, j) => <th key={j}><InlineText text={c} /></th>)}</tr></thead>
                  )}
                  <tbody>
                    {b.rows.map((row, j) => <tr key={j}>{row.map((c, k) => <td key={k}><InlineText text={c} /></td>)}</tr>)}
                  </tbody>
                </table>
              </div>
            );
          default:
            return <p key={i}><InlineText text={b.text} /></p>;
        }
      })}
    </div>
  );
}
