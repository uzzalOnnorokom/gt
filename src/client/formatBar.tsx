import { type ReactNode, useRef } from 'react';
import { useI18n } from './i18n';
import { type FormatTag } from './questionText';

type Field = HTMLTextAreaElement | HTMLInputElement;
const isTextField = (el: EventTarget | null): el is Field =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'search'));

const STYLES: { tag: FormatTag; label: ReactNode; title: 'formatBold' | 'formatItalic' | 'formatUnderline' | 'formatMark' }[] = [
  { tag: 'b', label: <strong>B</strong>, title: 'formatBold' },
  { tag: 'i', label: <em>I</em>, title: 'formatItalic' },
  { tag: 'u', label: <u>U</u>, title: 'formatUnderline' },
  { tag: 'mark', label: <mark className="tx-mark">ab</mark>, title: 'formatMark' },
];
const COLOURS = ['red', 'blue', 'green', 'orange', 'purple'] as const;

/**
 * Buttons above some fields that wrap the selected text of the field last typed in with a format tag, such as
 * {b}…{/b} (see questionText.tsx). With nothing selected they insert an empty pair and put the cursor inside.
 * The text goes in through the browser's own typing, so the form sees the change and Ctrl+Z takes it back.
 */
export function FormatArea({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const last = useRef<Field | null>(null);

  const wrap = (tag: FormatTag) => {
    const field = last.current;
    if (!field || !field.isConnected) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const selected = field.value.slice(start, end);
    const open = `{${tag}}`;
    field.focus();
    field.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, `${open}${selected}{/${tag}}`)) return;
    field.setSelectionRange(start + open.length, start + open.length + selected.length);
  };

  // mousedown is held back so the field keeps its selection while a button is pressed.
  const button = (tag: FormatTag, label: ReactNode, title: string) => (
    <button key={tag} type="button" className={`format-button format-${tag}`} title={title} aria-label={title}
      onMouseDown={(e) => e.preventDefault()} onClick={() => wrap(tag)}>
      {label}
    </button>
  );

  return (
    <div className="format-area" onFocus={(e) => { if (isTextField(e.target)) last.current = e.target; }}>
      <div className="format-bar" role="toolbar" aria-label={t('formatBar')}>
        {STYLES.map((s) => button(s.tag, s.label, t(s.title)))}
        <span className="format-sep" aria-hidden="true" />
        {COLOURS.map((c) => button(c, <span className={`format-swatch tx-${c}`}>A</span>, t('formatColour', { v: t(`colour_${c}` as const) })))}
        <a className="format-help" href="#/bank/typography" target="_blank" rel="noreferrer">{t('formatHelp')}</a>
      </div>
      {children}
    </div>
  );
}
