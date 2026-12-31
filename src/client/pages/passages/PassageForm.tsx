import { useEffect, useRef, useState } from 'react';
import { blanksIn, type PassageKind } from '../../../shared/passage';
import type { ClassNode, PassageCheck, PassageInput } from '../../../shared/types';
import { api } from '../../api';
import { useI18n } from '../../i18n';
import { convertBlanks, joinLines, marksOf, topicHasBox, topicKindOf } from '../../passageMarkup';
import { FormatArea } from '../../formatBar';
import { PassageExplanation, PassageText } from './PassageText';

// The Form tab of Add passages: one passage at a time, field by field. The blanks are found in the text as it is
// typed ([a], or "(a) -----" as on paper), each with a box for its answer; written passages take a model answer.

type FormState = {
  chapterId: number | null;
  topicId: number | null;
  number: string;
  /** null: as the topic says. */
  kind: PassageKind | null;
  marks: string;
  instruction: string;
  withBox: boolean;
  box: string;
  body: string;
  answers: Record<string, string>;
  samples: Record<string, boolean>;
  /** Each blank's reason, optional. */
  whys: Record<string, string>;
  answer: string;
  explanation: string;
};

const FORM_KEY = 'examghor.passages.form';
const emptyForm = (): FormState => ({
  chapterId: null, topicId: null, number: '', kind: null, marks: '', instruction: '', withBox: false, box: '', body: '',
  answers: {}, samples: {}, whys: {}, answer: '', explanation: '',
});

function storedForm(): FormState {
  try {
    return { ...emptyForm(), ...JSON.parse(localStorage.getItem(FORM_KEY) ?? '{}') };
  } catch {
    return emptyForm();
  }
}

/** The next free label after the blanks already in the text: a, b, c … */
const nextLabel = (body: string) => {
  const used = new Set(blanksIn(convertBlanks(body)).map((b) => b.label));
  for (let c = 97; c < 123; c++) if (!used.has(String.fromCharCode(c))) return String.fromCharCode(c);
  return 'z';
};

export function PassageForm({ classes, classId, subjectId, onProblem }: {
  classes: ClassNode[];
  classId: number | undefined;
  subjectId: number | undefined;
  onProblem: (code: string) => string;
}) {
  const { t, num } = useI18n();
  const [form, setForm] = useState<FormState>(storedForm);
  const [checks, setChecks] = useState<PassageCheck | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem(FORM_KEY, JSON.stringify(form));
    } catch {
      // The form then lives only while the page is open.
    }
  }, [form]);
  const set = (change: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...change }));
    setChecks(null);
    setNote(null);
  };

  const klass = classes.find((k) => k.id === classId);
  const subject = klass?.subjects.find((s) => s.id === subjectId);
  const topic = subject?.topics.find((x) => x.id === form.topicId);
  const kind: PassageKind = form.kind ?? (topic ? topicKindOf(topic.name) : null) ?? 'gap';
  const showBox = form.withBox || (!!topic && topicHasBox(topic.name));
  // The text as paragraphs, with OCR's or the paper's blanks as [a] [b] ….
  const body = joinLines(convertBlanks(form.body));
  const labels = blanksIn(body);
  const answerOf = (label: string) => {
    const a = (form.answers[label] ?? '').trim();
    return a && form.samples[label] ? `~ ${a.replace(/^~\s*/, '')}` : a;
  };
  const input: PassageInput = {
    kind,
    classId: klass?.id ?? 0,
    subjectId: subject?.id ?? 0,
    chapterId: subject?.chapters.some((h) => h.id === form.chapterId) ? form.chapterId : null,
    topicId: topic?.id ?? null,
    instruction: form.instruction.trim(),
    body: kind === 'gap' ? body : joinLines(form.body),
    box: showBox && form.box.trim() ? form.box.trim() : null,
    blanks: kind === 'gap'
      ? labels.map(({ label }) => ({ label, answer: answerOf(label), ...(form.whys[label]?.trim() ? { why: form.whys[label].trim() } : {}) }))
      : [],
    answer: kind === 'written' ? form.answer.trim() || null : null,
    explanation: form.explanation.trim() || null,
    marks: marksOf(form.marks) ?? (kind === 'gap' ? labels.length * 0.5 : 0),
    number: /^\d{1,3}$/.test(form.number.trim()) ? Number(form.number) : null,
  };

  const addBlank = () => {
    const el = area.current;
    const at = el?.selectionStart ?? form.body.length;
    const label = nextLabel(form.body);
    const token = `[${label}]`;
    const before = form.body.slice(0, at);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    set({ body: `${before}${pad}${token} ${form.body.slice(at)}` });
    requestAnimationFrame(() => {
      el?.focus();
      const caret = before.length + pad.length + token.length + 1;
      el?.setSelectionRange(caret, caret);
    });
  };

  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      const [check] = await api.passages.check([input]);
      setChecks(check);
      if (!check.problems.length && !check.duplicateOf) {
        const result = await api.passages.saveAll([input]);
        if (result.saved.length) {
          setNote(t('passageSaved', { n: num(1) }));
          // Ready for the next question of the same paper and topic.
          setForm((f) => ({ ...emptyForm(), chapterId: f.chapterId, topicId: f.topicId, withBox: f.withBox,
            number: /^\d+$/.test(f.number) ? String(Number(f.number) + 1) : '' }));
          setChecks(null);
        }
      }
    } catch {
      setNote(t('genericError'));
    }
    setBusy(false);
  };

  if (!subject) return <div className="notice info">{t('passageProblemNoSubject')}</div>;
  return (
    <div className="card passage-form">
      <div className="passage-form-row">
        <label className="field compact">
          <span>{t('chapterName')}</span>
          <select value={form.chapterId ?? ''} onChange={(e) => set({ chapterId: Number(e.target.value) || null })}>
            <option value="">—</option>
            {subject.chapters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </label>
        <label className="field compact">
          <span>{t('subjectTopics')}</span>
          <select value={form.topicId ?? ''} onChange={(e) => set({ topicId: Number(e.target.value) || null, kind: null })}>
            <option value="">—</option>
            {subject.topics.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <label className="field compact passage-form-small">
          <span>{t('passageNumber')}</span>
          <input type="text" inputMode="numeric" value={form.number} onChange={(e) => set({ number: e.target.value })} />
        </label>
        <label className="field compact passage-form-small">
          <span>{t('passageMarksLabel')}</span>
          <input type="text" value={form.marks} placeholder={kind === 'gap' ? num(labels.length * 0.5) : '5'}
            onChange={(e) => set({ marks: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span>{t('passageKind')}</span>
        <div className="segmented">
          {(['gap', 'written'] as const).map((k) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => set({ kind: k })}>{t(`passageKind_${k}`)}</button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t('passageInstruction')}</span>
        <textarea rows={2} value={form.instruction} onChange={(e) => set({ instruction: e.target.value })} />
      </label>
      {kind === 'gap' && (
        <label className="check small">
          <input type="checkbox" checked={showBox} disabled={!!topic && topicHasBox(topic.name)} onChange={() => set({ withBox: !form.withBox })} />
          {t('passageHasBox')}
        </label>
      )}
      {kind === 'gap' && showBox && (
        <label className="field">
          <span>{t('passageBox')}</span>
          <textarea rows={4} value={form.box} placeholder={'what does ... look like\nwas born\nhad better'} onChange={(e) => set({ box: e.target.value })} />
          <small className="muted">{t('passageBoxHint')}</small>
        </label>
      )}
      <div className="field">
        <span>{t(kind === 'gap' ? 'passageText' : 'passageTextWritten')}</span>
        <textarea ref={area} rows={8} value={form.body} onChange={(e) => set({ body: e.target.value })} />
        {kind === 'gap' && (
          <div className="toolbar">
            <button type="button" className="btn small" onClick={addBlank}>+ {t('passageAddBlank', { v: nextLabel(form.body) })}</button>
            <small className="muted">{t('passageBlankHint')}</small>
          </div>
        )}
      </div>
      {kind === 'gap' ? (
        labels.length > 0 && (
          <div className="field">
            <span>{t('passageAnswers')}</span>
            <ul className="passage-form-answers">
              {labels.map(({ label, count }) => (
                <li key={label}>
                  <strong>({label})</strong>
                  <input type="text" value={form.answers[label] ?? ''} aria-label={t('blankN', { v: label })}
                    placeholder={count > 1 ? 'what does ... look like' : t('passageAnswerHint')}
                    onChange={(e) => set({ answers: { ...form.answers, [label]: e.target.value } })} />
                  <label className="check small" title={t('passageSampleHint')}>
                    <input type="checkbox" checked={!!form.samples[label]}
                      onChange={() => set({ samples: { ...form.samples, [label]: !form.samples[label] } })} />
                    {t('passageSample')}
                  </label>
                  <input type="text" className="passage-form-why" value={form.whys[label] ?? ''} aria-label={t('passageWhyN', { v: label })}
                    placeholder={t('passageWhy')} onChange={(e) => set({ whys: { ...form.whys, [label]: e.target.value } })} />
                </li>
              ))}
            </ul>
            <small className="muted">{t('passageAnswersHint')}</small>
          </div>
        )
      ) : (
        <label className="field">
          <span>{t('passageModelAnswer')}</span>
          <textarea rows={8} value={form.answer} onChange={(e) => set({ answer: e.target.value })} />
        </label>
      )}
      <div className="field">
        <span>{t('passageExplanation')}</span>
        <FormatArea>
          <textarea rows={4} value={form.explanation} aria-label={t('passageExplanation')}
            placeholder={t(kind === 'gap' ? 'passageExplanationGapHint' : 'passageExplanationWrittenHint')}
            onChange={(e) => set({ explanation: e.target.value })} />
        </FormatArea>
      </div>
      {(input.body || input.box) && (
        <details className="passage-model" open>
          <summary>{t('preview')}</summary>
          <p className="passage-instruction">{input.instruction}</p>
          <PassageText body={input.body} box={input.box} mode="answers" blanks={input.blanks} />
          <PassageExplanation blanks={input.blanks} explanation={input.explanation} />
        </details>
      )}
      {checks?.problems.map((x) => <div key={x} className="notice error small">{onProblem(x)}</div>)}
      {checks?.duplicateOf && (
        <div className="notice info small">{t('passageDuplicate')} <a href={`#/bank/passages/${checks.duplicateOf}`}>#{checks.duplicateOf}</a></div>
      )}
      {note && <div className="notice info">{note}</div>}
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy || !input.instruction} onClick={save}>{t('save')}</button>
        <button type="button" className="btn ghost" onClick={() => set({ ...emptyForm(), chapterId: form.chapterId, topicId: form.topicId })}>{t('passageFormClear')}</button>
      </div>
    </div>
  );
}
