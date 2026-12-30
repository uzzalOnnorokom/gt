import { type BlankResult, type PassageBlank, readAnswer, showAnswer, splitBody } from '../../../shared/passage';
import { useI18n } from '../../i18n';

// A passage's text with its blanks: a box to type in while sitting it, what was typed with the answer after,
// or the answers alone in the bank. A blank written twice ("what does [a] look [a]") gets a box for each part.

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
      {box.split('\n').map((w) => w.trim()).filter(Boolean).map((w, i) => <li key={i}>{w}</li>)}
    </ul>
  );
}

export function PassageText({ body, box, mode, responses = {}, onType, blanks, judged }: Props) {
  const { t } = useI18n();
  const answerOf = (label: string) => blanks?.find((b) => b.label === label)?.answer ?? '';
  // The answer's part for one box of a blank written more than once.
  const partOf = (label: string, part: number) => {
    const { accepted } = readAnswer(answerOf(label));
    return accepted.map((a) => a[part] ?? a.join(' ')).filter((x, i, all) => all.indexOf(x) === i).join(' / ');
  };
  const pieces = splitBody(body);
  const counts = new Map<string, number>();
  for (const p of pieces) if (typeof p !== 'string') counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
  return (
    <div className="passage">
      <PassageBox box={box} />
      {body && (
        <div className="passage-body">
          {pieces.map((p, i) => {
            if (typeof p === 'string') return <span key={i}>{p}</span>;
            const many = (counts.get(p.label) ?? 1) > 1;
            const typed = responses[p.label]?.[p.part] ?? '';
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
