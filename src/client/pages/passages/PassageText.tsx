import { type BlankResult, type PassageBlank, readAnswer, showAnswer, splitBody } from '../../../shared/passage';
import { useState } from 'react';
import { useI18n } from '../../i18n';
import { InlineText, QuestionText } from '../../questionText';

// A passage's text with its blanks: a box to type in while sitting it, what was typed with the answer after,
// or the answers alone in the bank. A blank written twice ("what does [a] look [a]") gets a box for each part.
// A passage with a box of words is sat by placing them: click a word, then a blank, and it moves there; click a
// placed word and it goes back to the box. A word in parts ("what does ... look like") fills each part of its blank.

type Props = {
  body: string;
  box: string | null;
  /** take: boxes to type in; result: typed answers marked right or wrong; answers: the bank's answers in place. */
  mode: 'take' | 'result' | 'answers';
  responses?: Record<string, string[]>;
  onType?: (label: string, part: number, value: string) => void;
  blanks?: PassageBlank[] | null;
  judged?: Record<string, BlankResult> | null;
};

export function PassageBox({ box }: { box: string | null }) {
  if (!box) return null;
  return (
    <ul className="passage-box">
      {boxWords(box).map((w, i) => <li key={i}>{w}</li>)}
    </ul>
  );
}

const boxWords = (box: string | null) => (box ?? '').split('\n').map((w) => w.trim()).filter(Boolean);
const wordParts = (word: string) => word.split(/\s*(?:\.\.\.|…)\s*/u).map((x) => x.trim()).filter(Boolean);
const sameParts = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function PassageText({ body, box, mode, responses = {}, onType, blanks, judged }: Props) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<number | null>(null);
  const answerOf = (label: string) => blanks?.find((b) => b.label === label)?.answer ?? '';
  // The answer's part for one box of a blank written more than once.
  const partOf = (label: string, part: number) => {
    const { accepted } = readAnswer(answerOf(label));
    return accepted.map((a) => a[part] ?? a.join(' ')).filter((x, i, all) => all.indexOf(x) === i).join(' / ');
  };
  const pieces = splitBody(body);
  const counts = new Map<string, number>();
  for (const p of pieces) if (typeof p !== 'string') counts.set(p.label, (counts.get(p.label) ?? 0) + 1);

  // Placing words: which box word each blank holds (each word once), and which words are still in the box.
  const placing = mode === 'take' && !!box && !!onType;
  const words = boxWords(box);
  const holds = new Map<string, number>();
  if (placing) {
    for (const [label, parts] of Object.entries(responses)) {
      const given = parts.filter(Boolean);
      if (!given.length) continue;
      const at = words.findIndex((w, i) => ![...holds.values()].includes(i)
        && (sameParts(wordParts(w), given) || w === given.join(' ')));
      if (at >= 0) holds.set(label, at);
    }
  }
  const used = new Set(holds.values());
  const clear = (label: string) => {
    for (let part = 0; part < (counts.get(label) ?? 1); part++) onType?.(label, part, '');
  };
  const place = (label: string) => {
    if (holds.has(label)) {
      // A placed word goes back to the box.
      clear(label);
      return;
    }
    if (picked === null) return;
    const count = counts.get(label) ?? 1;
    const parts = wordParts(words[picked]);
    clear(label);
    if (parts.length === count) parts.forEach((x, part) => onType?.(label, part, x));
    else onType?.(label, 0, parts.join(' '));
    setPicked(null);
  };

  return (
    <div className="passage">
      {placing ? (
        <div className="passage-box placing" role="group" aria-label={t('boxWords')}>
          {words.map((w, i) => (
            <button key={i} type="button" disabled={used.has(i)}
              className={`box-word${picked === i ? ' on' : ''}${used.has(i) ? ' used' : ''}`}
              onClick={() => setPicked(picked === i ? null : i)}>{w}</button>
          ))}
        </div>
      ) : <PassageBox box={box} />}
      {placing && <p className="muted small passage-place-hint">{t(picked === null ? 'boxPickHint' : 'boxPlaceHint')}</p>}
      {body && (
        <div className="passage-body">
          {pieces.map((p, i) => {
            if (typeof p === 'string') return <span key={i}>{p}</span>;
            const many = (counts.get(p.label) ?? 1) > 1;
            const typed = responses[p.label]?.[p.part] ?? '';
            if (placing) {
              return (
                <span key={i} className="blank">
                  {p.part === 0 && <small className="blank-label">({p.label})</small>}
                  <button type="button" className={`blank-slot${typed ? ' filled' : ''}${picked !== null && !typed ? ' ready' : ''}`}
                    aria-label={t('blankN', { v: p.label })} onClick={() => place(p.label)}>
                    {typed || '\u00a0'}
                  </button>
                </span>
              );
            }
            if (mode === 'take') {
              return (
                <span key={i} className="blank">
                  {p.part === 0 && <small className="blank-label">({p.label})</small>}
                  <input type="text" className="blank-input" aria-label={t('blankN', { v: p.label })} value={typed}
                    size={Math.max(6, typed.length + 1)} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                    onChange={(e) => onType?.(p.label, p.part, e.target.value)} />
                </span>
              );
            }
            if (mode === 'answers') {
              return (
                <span key={i} className="blank">
                  {p.part === 0 && <small className="blank-label">({p.label})</small>}
                  <span className="blank-answer">{many ? partOf(p.label, p.part) : showAnswer(answerOf(p.label)) || '—'}</span>
                </span>
              );
            }
            const result = judged?.[p.label] ?? 'wrong';
            const sample = readAnswer(answerOf(p.label)).sample;
            // A wrong answer shows the right one, and a sample answer always shows; once, at the blank's last box.
            const last = p.part === (counts.get(p.label) ?? 1) - 1;
            return (
              <span key={i} className={`blank ${sample && result === 'self' ? 'self' : result}`}>
                {p.part === 0 && <small className="blank-label">({p.label})</small>}
                <span className="blank-typed">{typed || '—'}</span>
                {last && (result !== 'right' || sample) && <span className="blank-correct">{showAnswer(answerOf(p.label))}</span>}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Why the answers are right: each blank's own reason, then the passage's explanation. Nothing when it has neither. */
export function PassageExplanation({ blanks, explanation }: { blanks: PassageBlank[] | null | undefined; explanation: string | null | undefined }) {
  const { t } = useI18n();
  const reasons = (blanks ?? []).filter((b) => b.why);
  if (!reasons.length && !explanation) return null;
  return (
    <div className="passage-explanation">
      <h4>{t('explanation')}</h4>
      {reasons.length > 0 && (
        <ul className="passage-reasons">
          {reasons.map((b) => (
            <li key={b.label}>
              <strong>({b.label}) {showAnswer(b.answer)}</strong>
              <span><InlineText text={b.why!} /></span>
            </li>
          ))}
        </ul>
      )}
      {explanation && <QuestionText text={explanation} />}
    </div>
  );
}
