import type { ReactNode } from 'react';

// Question text is plain text. Code in it is shown as a code block when it sits on its own
// lines (a question like "What does this print?" followed by the program), and `backticks`
// mark short code inside a sentence. A ``` line also starts or ends a code block.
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

/** Whether one line of a multi-line text reads as code rather than a sentence. */
function isCodeLine(line: string) {
  if (BANGLA.test(line)) return false;
  if (CODE_START.test(line)) return true;
  if (/^(\s{2,}|\t)\S/.test(line)) return true;
  if (/^\s*[{}]\s*;?\s*$/.test(line)) return true;
  // Ends like a statement or block, and not like a question or sentence.
  return /[;{}]\s*$/.test(line) && !/[?।.!]\s*$/.test(line);
}

type Block = { code: boolean; text: string };

export function splitCode(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  // A single line is a sentence, even one with code in it; only lines of their own become blocks.
  if (lines.length === 1) return [{ code: false, text }];
  const blocks: { code: boolean; lines: string[] }[] = [];
  let fenced = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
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

/** Text with `backtick` spans shown as inline code. For options and other one-line text. */
export function InlineText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const re = /`([^`\n]+)`/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push(<code key={m.index} className="inline-code">{m[1]}</code>);
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** A question's prompt or explanation: sentences as paragraphs, code lines as code blocks. */
export function QuestionText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className ? `question-text ${className}` : 'question-text'}>
      {splitCode(text).map((b, i) => (b.code
        ? <pre key={i} className="code-block"><code>{b.text}</code></pre>
        : <p key={i}><InlineText text={b.text} /></p>))}
    </div>
  );
}
