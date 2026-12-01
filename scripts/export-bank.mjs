// Writes build/bank-data.sql: the parts of the local question bank that D1 does not have yet.
// Once a topic, source exam or question is in D1 the website owns it, so edits and archiving
// made there are never overwritten. Rows match on natural keys (topic slug, exam_key,
// question_hash), never on local ids. Links are added only for a new question, topic or exam.
//   node scripts/export-bank.mjs --local|--remote [path/to/govt-it-questions.sqlite]
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const target = process.argv.includes('--remote') ? '--remote' : '--local';
const source = process.argv.slice(2).find((arg) => !arg.startsWith('--'))
    ?? new URL('../../govt-it-question-bank/govt-it-questions.sqlite', import.meta.url);
const db = new DatabaseSync(source, { readOnly: true });

function d1Keys(sql, column) {
    const output = execSync(`npx wrangler d1 execute govt-it-exam ${target} --json --command "${sql}"`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, CI: '1' },
    });
    return new Set(JSON.parse(output)[0].results.map((row) => row[column]));
}
const knownTopics = d1Keys('SELECT slug FROM topic', 'slug');
const knownExams = d1Keys('SELECT exam_key FROM exam_origin', 'exam_key');
const knownQuestions = d1Keys('SELECT question_hash FROM question', 'question_hash');

const sql = (value) => {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    return `'${String(value).replaceAll("'", "''")}'`;
};
const values = (...items) => items.map(sql).join(', ');
const lines = [];
const added = { topics: 0, exams: 0, questions: 0, links: 0 };

for (const t of db.prepare('SELECT slug, name FROM topic ORDER BY slug').all()) {
    if (knownTopics.has(t.slug)) continue;
    added.topics++;
    lines.push(`INSERT INTO topic (slug, name) VALUES (${values(t.slug, t.name)}) ON CONFLICT DO NOTHING;`);
}

for (const e of db.prepare('SELECT * FROM exam_origin ORDER BY id').all()) {
    if (knownExams.has(e.exam_key)) continue;
    added.exams++;
    lines.push(`INSERT INTO exam_origin (exam_key, exam_year, organization_name, exam_title, exam_date, source_url)
VALUES (${values(e.exam_key, e.exam_year, e.organization_name, e.exam_title, e.exam_date, e.source_url)})
ON CONFLICT DO NOTHING;`);
}

for (const q of db.prepare('SELECT * FROM question ORDER BY id').all()) {
    if (knownQuestions.has(q.question_hash)) continue;
    added.questions++;
    lines.push(`INSERT INTO question (question_hash, question_type, prompt, options_json, answer, explanation, answer_origin, answer_source_url)
VALUES (${values(q.question_hash, q.question_type, q.prompt, q.options_json, q.answer, q.explanation, q.answer_origin, q.answer_source_url)})
ON CONFLICT DO NOTHING;`);
}

const isNew = (hash, key) => !knownQuestions.has(hash) || !knownExams.has(key);

const links = db.prepare(`
    SELECT q.question_hash, e.exam_key, m.source_url, m.source_locator
    FROM question_exam_origin AS m
    JOIN question AS q ON q.id = m.question_id
    JOIN exam_origin AS e ON e.id = m.exam_origin_id
    ORDER BY m.question_id, m.exam_origin_id`).all();
for (const m of links) {
    if (!isNew(m.question_hash, m.exam_key)) continue;
    added.links++;
    lines.push(`INSERT INTO question_exam_origin (question_id, exam_origin_id, source_url, source_locator)
SELECT q.id, e.id, ${values(m.source_url, m.source_locator)} FROM question AS q, exam_origin AS e
WHERE q.question_hash = ${sql(m.question_hash)} AND e.exam_key = ${sql(m.exam_key)}
ON CONFLICT DO NOTHING;`);
}

const examSources = db.prepare(`
    SELECT q.question_hash, e.exam_key, s.source_url, s.source_locator
    FROM question_exam_source AS s
    JOIN question AS q ON q.id = s.question_id
    JOIN exam_origin AS e ON e.id = s.exam_origin_id
    ORDER BY s.question_id, s.exam_origin_id`).all();
for (const s of examSources) {
    if (!isNew(s.question_hash, s.exam_key)) continue;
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
    if (knownQuestions.has(s.question_hash)) continue;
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
    if (knownQuestions.has(t.question_hash) && knownTopics.has(t.slug)) continue;
    lines.push(`INSERT INTO question_topic (question_id, topic_id)
SELECT q.id, t.id FROM question AS q, topic AS t
WHERE q.question_hash = ${sql(t.question_hash)} AND t.slug = ${sql(t.slug)}
ON CONFLICT DO NOTHING;`);
}

// wrangler rejects an empty file.
if (lines.length === 0) lines.push('SELECT 1;');
mkdirSync(new URL('../build/', import.meta.url), { recursive: true });
writeFileSync(new URL('../build/bank-data.sql', import.meta.url), lines.join('\n') + '\n', 'utf8');
console.log(`New in ${target.slice(2)} D1: ${added.topics} topics, ${added.exams} source exams, `
    + `${added.questions} questions, ${added.links} exam links`);
