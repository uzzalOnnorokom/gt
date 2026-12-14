import { Hono } from 'hono';
import type { DraftCheck, DraftRow, DraftSaveResult, ImportNote, QuestionInput, QuestionProblem } from '../shared/types';
import { checkQuestion, insertQuestionStatements, isInt } from './bank';
import { draftFromRow, hashesOf, type LookupRows, lookupsFrom, lookupStatements } from './imports';
import { type AppEnv, classScope } from './session';

// Questions written in markup or the form on the "Add questions" page. The page sends them as rows of named
// cells, like Excel rows, so they are read by the same code (draftFromRow). /check says what saving would do;
// /save adds the good ones straight to the bank. Unlike an Excel import, every class, subject, chapter, tag and
// source must already exist: an unknown name stops that question, with the closest existing name suggested.
// Mounted under the bank router, whose middleware requires the Add questions menu.
export const drafts = new Hono<AppEnv>();

// Small requests keep each one inside the Free plan's 10 ms of CPU.
const MAX_CHECK = 50;
const MAX_SAVE = 25;

const parseRows = (body: any, max: number): DraftRow[] | null =>
  Array.isArray(body?.rows) && body.rows.length >= 1 && body.rows.length <= max
  && body.rows.every((r: any) => isInt(r?.rowNumber, 1, 100000) && r.cells && typeof r.cells === 'object')
    ? body.rows : null;

// Names compare equal without case, spaces, punctuation or zero-width joiners.
export const squash = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s‌‍:：()（）[\]\-–—_.,'"`’]/g, '');

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = next;
    }
  }
  return row[b.length];
}

/** The candidate closest to an unknown name, if it is close enough to be a slip. */
export function closest(value: string, candidates: string[]): string | undefined {
  const target = squash(value);
  let best: { name: string; d: number } | undefined;
  for (const name of candidates) {
    const d = distance(target, squash(name));
    if (!best || d < best.d) best = { name, d };
  }
  return best && best.d <= Math.max(2, Math.floor(target.length / 6)) ? best.name : undefined;
}

type Prepared = { row: DraftRow; input: QuestionInput | null; problems: QuestionProblem[]; notes: ImportNote[]; hash: string; hashes: string[] };

/**
 * Reads the rows against the bank's names, suggests names for unknown ones, and hashes the questions.
 * Classes outside scope (see classScope) count as unknown.
 */
async function prepare(db: D1Database, rows: DraftRow[], scope: string | null): Promise<Prepared[]> {
  const [topics, exams, classes, subjects, chapters] = await db.batch<any>(lookupStatements(db));
  const allowed: number[] | null = scope && JSON.parse(scope);
  const lookupRows: LookupRows = {
    topics: topics.results, exams: exams.results, subjects: subjects.results, chapters: chapters.results,
    classes: classes.results.filter((k) => !allowed || allowed.includes(k.id)),
  };
  const lookups = lookupsFrom(lookupRows, { classId: 0, subject: null, examId: null, sourceUrl: null });
  return Promise.all(rows.map(async (row) => {
    const { draft, notes } = draftFromRow(row, lookups);
    for (const note of notes) {
      const pool = note.code === 'unknown_class' ? lookupRows.classes.map((k) => k.name)
        : note.code === 'unknown_subject' ? lookupRows.subjects.filter((s) => s.class_id === draft.classId).map((s) => s.name)
        : note.code === 'unknown_chapter' ? lookupRows.chapters.filter((h) => h.subject_id === draft.subjectId).map((h) => h.name)
        : note.code === 'unknown_topic' ? lookupRows.topics.flatMap((t) => [t.slug, t.name])
        : note.code === 'unknown_source' ? lookupRows.exams.map((e) => e.exam_key)
        : [];
      const suggestion = closest(note.value, pool);
      if (suggestion) note.suggestion = suggestion;
    }
    const checked = checkQuestion(draft);
    const { hash, hashesJson } = await hashesOf(draft);
    return { row, input: checked.input, problems: checked.problems, notes, hash, hashes: JSON.parse(hashesJson) };
  }));
}

/** For each prepared row, the bank question with the same identity, if any. */
async function duplicates(db: D1Database, prepared: Prepared[]): Promise<(number | null)[]> {
  const { results } = await db.prepare(
    `SELECT r.key AS i, (SELECT q.id FROM question AS q WHERE q.question_hash IN (SELECT value FROM json_each(r.value))) AS id
     FROM json_each(?1) AS r`,
  ).bind(JSON.stringify(prepared.map((p) => p.hashes))).all<{ i: number; id: number | null }>();
  const byIndex = new Map(results.map((r) => [r.i, r.id]));
  return prepared.map((_, i) => byIndex.get(i) ?? null);
}

// An unknown type is only a guess from the options; every other unknown name stops the question.
const blocking = (notes: ImportNote[]) => notes.some((n) => n.code !== 'unknown_type');

drafts.post('/check', async (c) => {
  const rows = parseRows(await c.req.json().catch(() => null), MAX_CHECK);
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const prepared = await prepare(c.env.DB, rows, await classScope(c));
  const dupes = await duplicates(c.env.DB, prepared);
  const body: DraftCheck[] = prepared.map((p, i) => ({
    rowNumber: p.row.rowNumber, problems: p.problems, notes: p.notes, duplicateOf: dupes[i], hashes: p.hashes,
  }));
  return c.json(body);
});

drafts.post('/save', async (c) => {
  const rows = parseRows(await c.req.json().catch(() => null), MAX_SAVE);
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;
  const prepared = await prepare(db, rows, await classScope(c));
  const dupes = await duplicates(db, prepared);
  const result: DraftSaveResult = { saved: [], skipped: [] };
  const seen = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  const toSave: Prepared[] = [];
  prepared.forEach((p, i) => {
    const rowNumber = p.row.rowNumber;
    if (!p.input) result.skipped.push({ rowNumber, reason: 'problems' });
    else if (blocking(p.notes)) result.skipped.push({ rowNumber, reason: 'unknown_name' });
    else if (dupes[i] !== null || p.hashes.some((h) => seen.has(h))) result.skipped.push({ rowNumber, reason: 'duplicate' });
    else {
      p.hashes.forEach((h) => seen.add(h));
      toSave.push(p);
      statements.push(...insertQuestionStatements(db, p.input, p.hash));
    }
  });
  if (statements.length) {
    try {
      await db.batch(statements);
    } catch (error) {
      console.error('Saving drafts failed', error);
      return c.json({ error: 'save_failed' }, 409);
    }
    const { results } = await db.prepare(
      'SELECT id, question_hash FROM question WHERE question_hash IN (SELECT value FROM json_each(?1))',
    ).bind(JSON.stringify(toSave.map((p) => p.hash))).all<{ id: number; question_hash: string }>();
    const idByHash = new Map(results.map((r) => [r.question_hash, r.id]));
    for (const p of toSave) result.saved.push({ rowNumber: p.row.rowNumber, questionId: idByHash.get(p.hash)! });
  }
  return c.json(result);
});
