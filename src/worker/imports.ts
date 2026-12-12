import { Hono, type Context } from 'hono';
import type {
  ApproveResult,
  ImportDetail,
  ImportNote,
  ImportRowStatus,
  ImportSheetRow,
  ImportSummary,
  QuestionInput,
  QuestionType,
} from '../shared/types';
import {
  checkQuestion,
  identityHashes,
  insertQuestionStatements,
  isInt,
  isUrl,
  routeId,
  text,
} from './bank';
import { type AppEnv, classScope, inScope, mayUseClass } from './session';

// Mounted under the bank router, whose middleware requires the Add questions menu. A user limited to some
// classes sees only imports into those classes, and only rows in them are approved.
export const imports = new Hono<AppEnv>();

const MAX_ROWS_PER_IMPORT = 500;
// Small requests keep each one inside the Free plan's 10 ms of CPU.
const MAX_ROWS_PER_REQUEST = 50;
const MAX_APPROVE_PER_REQUEST = 25;
const OPTION_LETTERS = 'abcdefgh';
const BANGLA_LETTERS = ['ক', 'খ', 'গ', 'ঘ', 'ঙ', 'চ', 'ছ', 'জ'];

const toIso = (value: string) => `${value.replace(' ', 'T')}Z`;
const idList = (value: unknown, max: number) =>
  Array.isArray(value) && value.length <= max && value.every((x) => isInt(x, 1, Number.MAX_SAFE_INTEGER))
    ? [...new Set(value as number[])] : null;

/** Column titles the template uses, plus a few common alternatives. */
const COLUMNS: Record<string, string> = {
  type: 'type', question_type: 'type', 'ধরন': 'type',
  question: 'prompt', prompt: 'prompt', 'প্রশ্ন': 'prompt',
  answer: 'answer', correct_answer: 'answer', 'উত্তর': 'answer',
  explanation: 'explanation', 'ব্যাখ্যা': 'explanation',
  answer_origin: 'answerOrigin',
  answer_source_url: 'answerSourceUrl',
  // "tags" is the column the template uses; older sheets with "topics" still import.
  tags: 'topics', tag: 'topics', topics: 'topics', topic: 'topics',
  source_exam: 'sourceExam', exam_key: 'sourceExam',
  source_url: 'sourceUrl',
  locator: 'locator', question_no: 'locator', no: 'locator',
  class: 'className', 'শ্রেণি': 'className',
  subject: 'subjectName', 'বিষয়': 'subjectName',
  chapter: 'chapterName', 'অধ্যায়': 'chapterName',
};

const columnKey = (title: string) => title.normalize('NFC').trim().toLowerCase().replace(/[\s-]+/g, '_');

/** option_a … option_h or option_1 … option_8 → 0 … 7. */
function optionIndex(key: string) {
  const match = /^option_?([a-h1-8])$/.exec(key);
  if (!match) return -1;
  const mark = match[1];
  return /\d/.test(mark) ? Number(mark) - 1 : OPTION_LETTERS.indexOf(mark);
}

export type Lookups = {
  // Keyed by lower-case name; subjects by `${classId}:${name}`, chapters by `${subjectId}:${name}`.
  classByName: Map<string, number>;
  subjectByName: Map<string, number>;
  chapterByName: Map<string, number>;
  defaultClassId: number;
  defaultSubject: { id: number; classId: number } | null;
  topicBySlug: Map<string, number>;
  topicByName: Map<string, number>;
  examByKey: Map<string, { id: number; url: string }>;
  examById: Map<number, { id: number; url: string }>;
  defaultExam: { id: number; url: string } | null;
  defaultSourceUrl: string | null;
};

/** The tables that names in a sheet or in markup are matched against, in one batch. */
export const lookupStatements = (db: D1Database) => [
  db.prepare('SELECT id, slug, name FROM topic'),
  db.prepare('SELECT id, exam_key, source_url FROM exam_origin'),
  db.prepare('SELECT id, name FROM class'),
  db.prepare('SELECT id, class_id, name FROM subject'),
  db.prepare('SELECT id, subject_id, name FROM chapter'),
];

export type LookupRows = { topics: any[]; exams: any[]; classes: any[]; subjects: any[]; chapters: any[] };

/** defaultClassId 0 means a row must name its class. */
export function lookupsFrom(rows: LookupRows, defaults: {
  classId: number;
  subject: { id: number; classId: number } | null;
  examId: number | null;
  sourceUrl: string | null;
}): Lookups {
  const examById = new Map<number, { id: number; url: string }>(
    rows.exams.map((e) => [e.id, { id: e.id, url: e.source_url }]),
  );
  return {
    classByName: new Map(rows.classes.map((k) => [k.name.toLowerCase(), k.id])),
    subjectByName: new Map(rows.subjects.map((s) => [`${s.class_id}:${s.name.toLowerCase()}`, s.id])),
    chapterByName: new Map(rows.chapters.map((h) => [`${h.subject_id}:${h.name.toLowerCase()}`, h.id])),
    defaultClassId: defaults.classId,
    defaultSubject: defaults.subject,
    topicBySlug: new Map(rows.topics.map((t) => [t.slug.toLowerCase(), t.id])),
    topicByName: new Map(rows.topics.map((t) => [t.name.toLowerCase(), t.id])),
    examByKey: new Map(rows.exams.map((e) => [e.exam_key.toLowerCase(), { id: e.id, url: e.source_url }])),
    examById,
    defaultExam: defaults.examId ? examById.get(defaults.examId) ?? null : null,
    defaultSourceUrl: defaults.sourceUrl,
  };
}

/** Turns one spreadsheet row into a question draft. The draft may still fail checkQuestion. */
export function draftFromRow(row: ImportSheetRow, lookups: Lookups): { draft: QuestionInput; notes: ImportNote[] } {
  const notes: ImportNote[] = [];
  const fields: Record<string, string> = {};
  const options: string[] = [];
  for (const [title, raw] of Object.entries(row.cells)) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    const key = columnKey(title);
    const index = optionIndex(key);
    if (index >= 0) options[index] = value;
    else if (COLUMNS[key]) fields[COLUMNS[key]] = value;
  }
  const optionList = options.filter(Boolean);

  const typeText = (fields.type ?? '').toLowerCase();
  let type: QuestionType = optionList.length ? 'mcq' : 'written';
  if (['mcq', 'm', 'বহুনির্বাচনী'].includes(typeText)) type = 'mcq';
  else if (['written', 'w', 'লিখিত'].includes(typeText)) type = 'written';
  else if (typeText) notes.push({ code: 'unknown_type', value: fields.type });

  // An MCQ answer may be a letter (A, ক), a number (1) or the option's own text.
  let answer = fields.answer ?? '';
  if (type === 'mcq' && answer) {
    const lower = answer.toLowerCase();
    let index = -1;
    if (/^[a-h]$/.test(lower)) index = OPTION_LETTERS.indexOf(lower);
    else if (/^[1-8]$/.test(lower)) index = Number(lower) - 1;
    else if (BANGLA_LETTERS.includes(answer)) index = BANGLA_LETTERS.indexOf(answer);
    else index = optionList.findIndex((o) => o.toLowerCase() === lower);
    if (index >= 0 && index < optionList.length) answer = optionList[index];
  }

  // The row's class, subject and chapter columns win over the defaults chosen at upload.
  // The default subject applies only to rows of its class that name no subject.
  let classId = lookups.defaultClassId;
  if (fields.className) {
    const id = lookups.classByName.get(fields.className.toLowerCase());
    if (id) classId = id;
    else notes.push({ code: 'unknown_class', value: fields.className });
  } else if (!classId) {
    notes.push({ code: 'missing_class', value: '' });
  }
  let subjectId = lookups.defaultSubject?.classId === classId ? lookups.defaultSubject.id : null;
  if (fields.subjectName) {
    subjectId = lookups.subjectByName.get(`${classId}:${fields.subjectName.toLowerCase()}`) ?? null;
    if (!subjectId) notes.push({ code: 'unknown_subject', value: fields.subjectName });
  }
  let chapterId: number | null = null;
  if (fields.chapterName) {
    chapterId = subjectId ? lookups.chapterByName.get(`${subjectId}:${fields.chapterName.toLowerCase()}`) ?? null : null;
    if (!chapterId) notes.push({ code: 'unknown_chapter', value: fields.chapterName });
  }

  const topicIds: number[] = [];
  for (const name of (fields.topics ?? '').split(/[,;|\n]/).map((x) => x.trim()).filter(Boolean)) {
    const id = lookups.topicBySlug.get(name.toLowerCase()) ?? lookups.topicByName.get(name.toLowerCase());
    if (id) topicIds.push(id);
    else notes.push({ code: 'unknown_topic', value: name });
  }

  let exam = lookups.defaultExam;
  if (fields.sourceExam) {
    const key = fields.sourceExam.toLowerCase();
    exam = lookups.examByKey.get(key) ?? (/^\d+$/.test(key) ? lookups.examById.get(Number(key)) ?? null : null);
    if (!exam) notes.push({ code: 'unknown_source', value: fields.sourceExam });
  }
  const sources = exam
    ? [{
        examOriginId: exam.id,
        sourceUrl: fields.sourceUrl ?? lookups.defaultSourceUrl ?? exam.url,
        locator: fields.locator ?? `Row ${row.rowNumber}`,
      }]
    : [];

  const origin = (fields.answerOrigin ?? '').toLowerCase();
  return {
    draft: {
      classId,
      subjectId,
      chapterId,
      type,
      prompt: fields.prompt ?? '',
      options: type === 'mcq' ? optionList : null,
      answer,
      explanation: fields.explanation ?? '',
      answerOrigin: origin.startsWith('pub') || origin.startsWith('প্রকাশ') ? 'published' : 'worked',
      answerSourceUrl: fields.answerSourceUrl ?? null,
      topicIds: [...new Set(topicIds)],
      // Topics are set on the question page after approval; the sheet has no column for them.
      subjectTopicIds: [],
      sources,
    },
    notes,
  };
}

export async function hashesOf(draft: QuestionInput) {
  const hashes = await identityHashes(draft.type, draft.prompt ?? '', draft.type === 'mcq' ? draft.options ?? [] : null);
  return { hash: hashes[0], hashesJson: JSON.stringify(hashes) };
}

const SUMMARY_SELECT = `
  SELECT i.id, i.file_name, i.created_at, i.default_class_id, u.display_name,
         k.name || coalesce(' › ' || s.name, '') AS default_placement,
         CASE WHEN e.id IS NULL THEN NULL ELSE e.organization_name || ' ' || e.exam_year || ' — ' || e.exam_title END AS default_source,
         count(r.id) AS total,
         count(r.id) FILTER (WHERE r.status = 'pending') AS pending,
         count(r.id) FILTER (WHERE r.status = 'approved') AS approved,
         count(r.id) FILTER (WHERE r.status = 'rejected') AS rejected
  FROM question_import AS i
  JOIN app_user AS u ON u.id = i.created_by_user_id
  LEFT JOIN class AS k ON k.id = i.default_class_id
  LEFT JOIN subject AS s ON s.id = i.default_subject_id
  LEFT JOIN exam_origin AS e ON e.id = i.default_exam_origin_id
  LEFT JOIN question_import_row AS r ON r.import_id = i.id`;

/** Whether the import exists and its class is one the user may work on. */
async function importInScope(c: Context<AppEnv>, id: number) {
  const row = await c.env.DB.prepare('SELECT default_class_id FROM question_import WHERE id = ?1').bind(id).first<{ default_class_id: number | null }>();
  return row !== null && (await mayUseClass(c, row.default_class_id));
}

const toSummary = (r: any): ImportSummary => ({
  id: r.id,
  fileName: r.file_name,
  createdAt: toIso(r.created_at),
  createdBy: r.display_name,
  defaultPlacement: r.default_placement,
  defaultSource: r.default_source,
  total: r.total,
  pending: r.pending,
  approved: r.approved,
  rejected: r.rejected,
});

imports.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `${SUMMARY_SELECT} WHERE ${inScope('i.default_class_id', '?1')}
     GROUP BY i.id ORDER BY i.created_at DESC, i.id DESC LIMIT 100`,
  ).bind(await classScope(c)).all<any>();
  return c.json(results.map(toSummary));
});

imports.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const fileName = text(body?.fileName, 200);
  const optionalId = (value: unknown) => value === null || value === undefined || isInt(value, 1, Number.MAX_SAFE_INTEGER);
  const defaultSourceUrl = body?.defaultSourceUrl ? String(body.defaultSourceUrl).trim() : null;
  if (!fileName || !isInt(body.defaultClassId, 1, Number.MAX_SAFE_INTEGER)
    || !optionalId(body.defaultSubjectId) || !optionalId(body.defaultExamOriginId)
    || (defaultSourceUrl !== null && !isUrl(defaultSourceUrl))) return c.json({ error: 'invalid' }, 400);
  if (!await mayUseClass(c, body.defaultClassId)) return c.json({ error: 'class_scope' }, 403);
  try {
    // Inserts nothing unless the class exists and the default subject (if any) belongs to it.
    const row = await c.env.DB.prepare(
      `INSERT INTO question_import (created_by_user_id, file_name, default_exam_origin_id, default_source_url,
                                    default_class_id, default_subject_id)
       SELECT ?1, ?2, ?3, ?4, id, ?6 FROM class
       WHERE id = ?5 AND (?6 IS NULL OR EXISTS (SELECT 1 FROM subject WHERE id = ?6 AND class_id = ?5))
       RETURNING id`,
    ).bind(c.get('userId'), fileName, body.defaultExamOriginId ?? null, defaultSourceUrl,
      body.defaultClassId, body.defaultSubjectId ?? null).first<{ id: number }>();
    return row ? c.json({ id: row.id }, 201) : c.json({ error: 'invalid' }, 400);
  } catch {
    return c.json({ error: 'invalid' }, 400);
  }
});

imports.post('/:id/rows', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const rows: ImportSheetRow[] | null = Array.isArray(body?.rows) && body.rows.length <= MAX_ROWS_PER_REQUEST
    && body.rows.every((r: any) => isInt(r?.rowNumber, 1, 100000) && r.cells && typeof r.cells === 'object')
    ? body.rows : null;
  if (!rows) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;

  const [batchInfo, topics, exams, classes, subjects, chapters] = await db.batch<any>([
    db.prepare(
      `SELECT i.default_exam_origin_id, i.default_source_url, i.default_class_id, i.default_subject_id,
              (SELECT class_id FROM subject WHERE id = i.default_subject_id) AS default_subject_class_id,
              (SELECT count(*) FROM question_import_row WHERE import_id = i.id) AS row_count
       FROM question_import AS i WHERE i.id = ?1`,
    ).bind(id),
    ...lookupStatements(db),
  ]);
  const info = batchInfo.results[0];
  if (!info || !await mayUseClass(c, info.default_class_id)) return c.json({ error: 'not_found' }, 404);
  const scope = await classScope(c);
  const allowed: number[] | null = scope && JSON.parse(scope);
  // An import whose default class was deleted can take no more rows.
  if (!info.default_class_id) return c.json({ error: 'invalid' }, 400);
  if (info.row_count + rows.length > MAX_ROWS_PER_IMPORT) return c.json({ error: 'too_many_rows' }, 413);

  const lookups = lookupsFrom(
    {
      topics: topics.results, exams: exams.results, subjects: subjects.results, chapters: chapters.results,
      classes: classes.results.filter((k: any) => !allowed || allowed.includes(k.id)),
    },
    {
      classId: info.default_class_id,
      subject: info.default_subject_id ? { id: info.default_subject_id, classId: info.default_subject_class_id } : null,
      examId: info.default_exam_origin_id,
      sourceUrl: info.default_source_url,
    },
  );

  const statements = await Promise.all(rows.map(async (row) => {
    const { draft, notes } = draftFromRow(row, lookups);
    const { hash, hashesJson } = await hashesOf(draft);
    return db.prepare(
      `INSERT INTO question_import_row (import_id, row_number, data_json, notes_json, question_hash, hashes_json)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (import_id, row_number) DO NOTHING`,
    ).bind(id, row.rowNumber, JSON.stringify(draft), JSON.stringify(notes), hash, hashesJson);
  }));
  if (statements.length) await db.batch(statements);
  return c.json({ received: rows.length }, 201);
});

imports.get('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const db = c.env.DB;
  const [summary, rows] = await db.batch<any>([
    db.prepare(`${SUMMARY_SELECT} WHERE i.id = ?1 GROUP BY i.id`).bind(id),
    // A row is a duplicate if its question is already in the bank, or an earlier row of this import has it.
    db.prepare(
      `SELECT r.id, r.row_number, r.status, r.data_json, r.notes_json, r.question_id,
              (SELECT q.id FROM question AS q
               WHERE q.question_hash IN (SELECT value FROM json_each(r.hashes_json))
                 AND (r.question_id IS NULL OR q.id <> r.question_id)) AS duplicate_of,
              (SELECT min(o.row_number) FROM question_import_row AS o
               WHERE o.import_id = r.import_id AND o.question_hash = r.question_hash
                 AND o.row_number < r.row_number AND o.status <> 'rejected') AS duplicate_row
       FROM question_import_row AS r WHERE r.import_id = ?1 ORDER BY r.row_number`,
    ).bind(id),
  ]);
  if (!summary.results[0] || !await mayUseClass(c, summary.results[0].default_class_id)) return c.json({ error: 'not_found' }, 404);
  const detail: ImportDetail = {
    ...toSummary(summary.results[0]),
    rows: rows.results.map((r) => {
      const data = JSON.parse(r.data_json);
      return {
        id: r.id,
        rowNumber: r.row_number,
        status: r.status as ImportRowStatus,
        data,
        notes: JSON.parse(r.notes_json),
        problems: r.status === 'pending' ? checkQuestion(data).problems : [],
        duplicateOf: r.status === 'pending' ? r.duplicate_of : null,
        duplicateRow: r.status === 'pending' ? r.duplicate_row : null,
        questionId: r.question_id,
      };
    }),
  };
  return c.json(detail);
});

// Saves a corrected draft. Edits clear the row's notes, since the admin has now chosen the values.
imports.put('/:id/rows/:rowId', async (c) => {
  const id = routeId(c.req.param('id'));
  const rowId = routeId(c.req.param('rowId'));
  const body = await c.req.json().catch(() => null);
  if (id === null || rowId === null || !await importInScope(c, id)) return c.json({ error: 'not_found' }, 404);
  const checked = checkQuestion(body?.data);
  if (!checked.input) return c.json({ error: 'invalid', problems: checked.problems }, 400);
  const { hash, hashesJson } = await hashesOf(checked.input);
  const { meta } = await c.env.DB.prepare(
    `UPDATE question_import_row SET data_json = ?3, notes_json = '[]', question_hash = ?4, hashes_json = ?5
     WHERE id = ?2 AND import_id = ?1 AND status = 'pending'`,
  ).bind(id, rowId, JSON.stringify(checked.input), hash, hashesJson).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_pending' }, 409);
});

imports.post('/:id/approve', async (c) => {
  const id = routeId(c.req.param('id'));
  const body = await c.req.json().catch(() => null);
  const rowIds = idList(body?.rowIds, MAX_APPROVE_PER_REQUEST);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  if (!rowIds) return c.json({ error: 'invalid' }, 400);
  const db = c.env.DB;

  const { results } = await db.prepare(
    `SELECT r.id, r.status, r.data_json, r.question_hash, r.hashes_json,
            (SELECT q.id FROM question AS q
             WHERE q.question_hash IN (SELECT value FROM json_each(r.hashes_json))) AS duplicate_of
     FROM question_import_row AS r
     WHERE r.import_id = ?1 AND r.id IN (SELECT value FROM json_each(?2))
     ORDER BY r.row_number`,
  ).bind(id, JSON.stringify(rowIds)).all<any>();

  const result: ApproveResult = { approved: [], skipped: [] };
  const seen = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  const scope = await classScope(c);
  const allowed: number[] | null = scope && JSON.parse(scope);
  for (const row of results) {
    const hashes: string[] = JSON.parse(row.hashes_json);
    const checked = checkQuestion(JSON.parse(row.data_json));
    if (row.status !== 'pending') result.skipped.push({ id: row.id, reason: 'not_pending' });
    else if (!checked.input || (allowed && !allowed.includes(checked.input.classId))) result.skipped.push({ id: row.id, reason: 'problems' });
    else if (row.duplicate_of || hashes.some((h) => seen.has(h))) result.skipped.push({ id: row.id, reason: 'duplicate' });
    else {
      hashes.forEach((h) => seen.add(h));
      result.approved.push(row.id);
      statements.push(
        ...insertQuestionStatements(db, checked.input, row.question_hash),
        db.prepare(
          `UPDATE question_import_row
           SET status = 'approved', reviewed_at = datetime('now'),
               question_id = (SELECT id FROM question WHERE question_hash = ?2)
           WHERE id = ?1`,
        ).bind(row.id, row.question_hash),
      );
    }
  }
  if (statements.length) {
    try {
      await db.batch(statements);
    } catch (error) {
      console.error('Import approval failed', error);
      return c.json({ error: 'approve_failed' }, 409);
    }
  }
  return c.json(result);
});

const setStatus = (from: ImportRowStatus, to: ImportRowStatus) => async (c: Context<AppEnv>) => {
  const id = routeId(c.req.param('id') ?? '');
  const body = await c.req.json().catch(() => null);
  const rowIds = idList(body?.rowIds, MAX_ROWS_PER_IMPORT);
  if (id === null || !await importInScope(c, id)) return c.json({ error: 'not_found' }, 404);
  if (!rowIds) return c.json({ error: 'invalid' }, 400);
  const { meta } = await c.env.DB.prepare(
    `UPDATE question_import_row SET status = ?3, reviewed_at = CASE WHEN ?3 = 'pending' THEN NULL ELSE datetime('now') END
     WHERE import_id = ?1 AND status = ?4 AND id IN (SELECT value FROM json_each(?2))`,
  ).bind(id, JSON.stringify(rowIds), to, from).run();
  return c.json({ changed: meta.changes });
};

imports.post('/:id/reject', setStatus('pending', 'rejected'));
imports.post('/:id/reopen', setStatus('rejected', 'pending'));

// Removes the import and its waiting rows; questions already approved stay in the bank.
imports.delete('/:id', async (c) => {
  const id = routeId(c.req.param('id'));
  if (id === null || !await importInScope(c, id)) return c.json({ error: 'not_found' }, 404);
  const { meta } = await c.env.DB.prepare('DELETE FROM question_import WHERE id = ?1').bind(id).run();
  return meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
});
