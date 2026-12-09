// Writes build/bank-data.sql: the parts of the local question bank that D1 does not have yet.
// Once a topic, source exam or question is in D1 the website owns it, so edits and archiving
// made there are never overwritten. Rows match on natural keys (topic slug, exam_key,
// question_hash), never on local ids. Links are added only for a new question, topic or exam.
// New questions go into the class named by --class (default "Govt IT Exam"), which must exist in D1.
//   node scripts/export-bank.mjs --local|--remote [--class "Govt IT Exam"] [path/to/govt-it-questions.sqlite]
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
const target = args.includes('--remote') ? '--remote' : '--local';
const classFlag = args.indexOf('--class');
const className = classFlag >= 0 ? args[classFlag + 1] : 'Govt IT Exam';
const source = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--class')
    ?? new URL('../../govt-it-question-bank/govt-it-questions.sqlite', import.meta.url);
const db = new DatabaseSync(source, { readOnly: true });

function d1Rows(sql) {
    const output = execSync(`npx wrangler d1 execute govt-it-exam ${target} --json --command "${sql.replace(/\s+/g, ' ')}"`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, CI: '1' },
    });
    return JSON.parse(output)[0].results;
}
const d1Keys = (sql, column) => new Set(d1Rows(sql).map((row) => row[column]));
const knownTopics = d1Keys('SELECT slug FROM topic', 'slug');
const knownExams = d1Keys('SELECT exam_key FROM exam_origin', 'exam_key');
const knownQuestions = d1Keys('SELECT question_hash FROM question', 'question_hash');

const sql = (value) => {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    return `'${String(value).replaceAll("'", "''")}'`;
};
const values = (...items) => items.map(sql).join(', ');
// A subquery, so the SQL works whatever id the class has in each database.
const CLASS_ID = `(SELECT id FROM class WHERE name = ${sql(className)})`;
const lines = [];
const added = { topics: 0, exams: 0, questions: 0, links: 0 };

// The local bank holds the Govt IT exam questions, so its tags join that category there.
const topicCategory = className === 'Govt IT Exam' ? 'govt_it' : 'custom';
for (const t of db.prepare('SELECT slug, name FROM topic ORDER BY slug').all()) {
    if (knownTopics.has(t.slug)) continue;
    added.topics++;
    lines.push(`INSERT INTO topic (slug, name, category) VALUES (${values(t.slug, t.name, topicCategory)}) ON CONFLICT DO NOTHING;`);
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
    lines.push(`INSERT INTO question (question_hash, question_type, prompt, options_json, answer, explanation, answer_origin, answer_source_url, class_id)
VALUES (${values(q.question_hash, q.question_type, q.prompt, q.options_json, q.answer, q.explanation, q.answer_origin, q.answer_source_url)}, ${CLASS_ID})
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

// A new question takes the subject most questions sharing its topic tags already have in that class.
// The tag → subject counts are read from D1 once and the choice is made here, so each new question
// costs one indexed UPDATE. Doing the join in D1 for every new question read millions of rows and
// used up the free plan's daily read limit after a sync of 2,224 questions.
if (added.questions) {
    const counts = d1Rows(`SELECT t.slug, o.subject_id, count(*) AS n
        FROM question_topic AS qt JOIN topic AS t ON t.id = qt.topic_id
        JOIN question AS o ON o.id = qt.question_id JOIN class AS k ON k.id = o.class_id
        WHERE o.subject_id IS NOT NULL AND k.name = ${sql(className)}
        GROUP BY t.slug, o.subject_id`);
    const bySlug = new Map();
    for (const row of counts) {
        if (!bySlug.has(row.slug)) bySlug.set(row.slug, []);
        bySlug.get(row.slug).push(row);
    }
    const slugsOf = new Map();
    for (const t of tags) {
        if (knownQuestions.has(t.question_hash)) continue;
        if (!slugsOf.has(t.question_hash)) slugsOf.set(t.question_hash, []);
        slugsOf.get(t.question_hash).push(t.slug);
    }
    for (const [hash, slugs] of slugsOf) {
        const votes = new Map();
        for (const slug of slugs) {
            for (const row of bySlug.get(slug) ?? []) votes.set(row.subject_id, (votes.get(row.subject_id) ?? 0) + row.n);
        }
        const best = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
        if (!best) continue;
        lines.push(`UPDATE question SET subject_id = ${best[0]} WHERE question_hash = ${sql(hash)} AND subject_id IS NULL;`);
    }
}

// wrangler rejects an empty file.
if (lines.length === 0) lines.push('SELECT 1;');
mkdirSync(new URL('../build/', import.meta.url), { recursive: true });
writeFileSync(new URL('../build/bank-data.sql', import.meta.url), lines.join('\n') + '\n', 'utf8');
console.log(`New in ${target.slice(2)} D1: ${added.topics} topics, ${added.exams} source exams, `
    + `${added.questions} questions, ${added.links} exam links`);
