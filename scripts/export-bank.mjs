// Writes build/bank-data.sql: upserts of the question bank for D1.
// Rows are matched on natural keys (topic slug, exam_key, question_hash), never on local ids,
// so rebuilding the local bank cannot point existing attempts at different questions.
// Rows removed from the local bank are not removed from D1.
//   node scripts/export-bank.mjs [path/to/govt-it-questions.sqlite]
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const source = process.argv[2] ?? new URL('../../govt-it-question-bank/govt-it-questions.sqlite', import.meta.url);
const db = new DatabaseSync(source, { readOnly: true });

const sql = (value) => {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    return `'${String(value).replaceAll("'", "''")}'`;
};
const values = (...items) => items.map(sql).join(', ');
const lines = [];

for (const t of db.prepare('SELECT slug, name FROM topic ORDER BY slug').all()) {
    lines.push(`INSERT INTO topic (slug, name) VALUES (${values(t.slug, t.name)})
ON CONFLICT (slug) DO UPDATE SET name = excluded.name;`);
}

for (const e of db.prepare('SELECT * FROM exam_origin ORDER BY id').all()) {
    lines.push(`INSERT INTO exam_origin (exam_key, exam_year, organization_name, exam_title, exam_date, source_url)
VALUES (${values(e.exam_key, e.exam_year, e.organization_name, e.exam_title, e.exam_date, e.source_url)})
ON CONFLICT (exam_key) DO UPDATE SET exam_year = excluded.exam_year,
    organization_name = excluded.organization_name, exam_title = excluded.exam_title,
    exam_date = excluded.exam_date, source_url = excluded.source_url;`);
}

for (const q of db.prepare('SELECT * FROM question ORDER BY id').all()) {
    lines.push(`INSERT INTO question (question_hash, question_type, prompt, options_json, answer, explanation, answer_origin, answer_source_url)
VALUES (${values(q.question_hash, q.question_type, q.prompt, q.options_json, q.answer, q.explanation, q.answer_origin, q.answer_source_url)})
ON CONFLICT (question_hash) DO UPDATE SET prompt = excluded.prompt, options_json = excluded.options_json,
    answer = excluded.answer, explanation = excluded.explanation, answer_origin = excluded.answer_origin,
    answer_source_url = excluded.answer_source_url;`);
}

const links = db.prepare(`
    SELECT q.question_hash, e.exam_key, m.source_url, m.source_locator
    FROM question_exam_origin AS m
    JOIN question AS q ON q.id = m.question_id
    JOIN exam_origin AS e ON e.id = m.exam_origin_id
    ORDER BY m.question_id, m.exam_origin_id`).all();
for (const m of links) {
    lines.push(`INSERT INTO question_exam_origin (question_id, exam_origin_id, source_url, source_locator)
SELECT q.id, e.id, ${values(m.source_url, m.source_locator)} FROM question AS q, exam_origin AS e
WHERE q.question_hash = ${sql(m.question_hash)} AND e.exam_key = ${sql(m.exam_key)}
ON CONFLICT (question_id, exam_origin_id) DO UPDATE SET source_url = excluded.source_url, source_locator = excluded.source_locator;`);
}

const examSources = db.prepare(`
    SELECT q.question_hash, e.exam_key, s.source_url, s.source_locator
    FROM question_exam_source AS s
    JOIN question AS q ON q.id = s.question_id
    JOIN exam_origin AS e ON e.id = s.exam_origin_id
    ORDER BY s.question_id, s.exam_origin_id`).all();
for (const s of examSources) {
    lines.push(`INSERT INTO question_exam_source (question_id, exam_origin_id, source_url, source_locator)
SELECT q.id, e.id, ${values(s.source_url, s.source_locator)} FROM question AS q, exam_origin AS e
WHERE q.question_hash = ${sql(s.question_hash)} AND e.exam_key = ${sql(s.exam_key)}
ON CONFLICT DO NOTHING;`);
}

const unattributed = db.prepare(`
    SELECT q.question_hash, s.source_url, s.source_locator
    FROM question_unattributed_source AS s
    JOIN question AS q ON q.id = s.question_id
    ORDER BY s.question_id`).all();
for (const s of unattributed) {
    lines.push(`INSERT INTO question_unattributed_source (question_id, source_url, source_locator)
SELECT q.id, ${values(s.source_url, s.source_locator)} FROM question AS q
WHERE q.question_hash = ${sql(s.question_hash)}
ON CONFLICT DO NOTHING;`);
}

const tags = db.prepare(`
    SELECT q.question_hash, t.slug
    FROM question_topic AS qt
    JOIN question AS q ON q.id = qt.question_id
    JOIN topic AS t ON t.id = qt.topic_id
    ORDER BY qt.question_id, t.slug`).all();
for (const t of tags) {
    lines.push(`INSERT INTO question_topic (question_id, topic_id)
SELECT q.id, t.id FROM question AS q, topic AS t
WHERE q.question_hash = ${sql(t.question_hash)} AND t.slug = ${sql(t.slug)}
ON CONFLICT DO NOTHING;`);
}

mkdirSync(new URL('../build/', import.meta.url), { recursive: true });
writeFileSync(new URL('../build/bank-data.sql', import.meta.url), lines.join('\n') + '\n', 'utf8');
console.log(`build/bank-data.sql: ${lines.length} statements`);
