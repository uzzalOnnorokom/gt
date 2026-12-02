// Turns a question file (JSON, format in docs/adding-questions.md) into SQL that adds its
// class, subject, chapters, tags and questions to D1. It checks the file first and refuses
// to write SQL if anything is wrong. Running the SQL twice adds nothing the second time.
//   node scripts/add-questions.mjs <questions.json> [build/add-questions.sql]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [input, output = 'build/add-questions.sql'] = process.argv.slice(2);
if (!input) {
    console.error('usage: node scripts/add-questions.mjs <questions.json> [output.sql]');
    process.exit(1);
}
const file = JSON.parse(readFileSync(input, 'utf8').replace(/^﻿/, ''));

const errors = [];
const fail = (where, message) => errors.push(`${where}: ${message}`);
const filled = (v) => typeof v === 'string' && v.trim().length > 0;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

if (!filled(file.class)) fail('class', 'missing');
if (file.subject !== undefined && file.subject !== null && !filled(file.subject)) fail('subject', 'must be text or null');
const chapters = file.chapters ?? [];
if (!Array.isArray(chapters) || !chapters.every(filled)) fail('chapters', 'must be a list of names');
if (chapters.length && !filled(file.subject)) fail('chapters', 'chapters need a subject');
const tagNames = file.tagNames ?? {};
for (const [slug, name] of Object.entries(tagNames)) {
    if (!SLUG.test(slug)) fail(`tagNames.${slug}`, 'slug must be lowercase English letters, digits and hyphens');
    if (!filled(name)) fail(`tagNames.${slug}`, 'name missing');
}
if (!Array.isArray(file.questions) || file.questions.length === 0) fail('questions', 'no questions');

// Same identity the importer and the website give a question (not literal, options unordered).
const normalize = (v) => v.normalize('NFC').replace(/\r\n?/g, '\n').trim().replace(/\s+/gu, ' ').toLowerCase();
const hashOf = (type, prompt, options) => createHash('sha256')
    .update(JSON.stringify([type, false, false, normalize(prompt), (options ?? []).map(normalize).sort()]))
    .digest('hex');

const seen = new Map();
(file.questions ?? []).forEach((q, i) => {
    const where = `questions[${i}] (#${i + 1})`;
    const type = q.type ?? 'mcq';
    if (type !== 'mcq' && type !== 'written') fail(where, 'type must be mcq or written');
    if (!filled(q.prompt)) fail(where, 'prompt missing');
    if (!filled(q.answer)) fail(where, 'answer missing');
    if (!filled(q.explanation)) fail(where, 'explanation missing');
    if (type === 'mcq') {
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 8 || !q.options.every(filled)) {
            fail(where, 'an MCQ needs 2 to 8 non-empty options');
        } else {
            if (new Set(q.options.map(normalize)).size !== q.options.length) fail(where, 'two options are the same');
            if (!q.options.includes(q.answer)) fail(where, `answer "${q.answer}" is not exactly one of the options`);
        }
    } else if (q.options) fail(where, 'a written question has no options');
    if (q.chapter !== undefined && q.chapter !== null
        && !(Number.isInteger(q.chapter) && q.chapter >= 1 && q.chapter <= chapters.length)) {
        fail(where, `chapter must be a number from 1 to ${chapters.length}`);
    }
    for (const slug of q.tags ?? []) {
        if (!SLUG.test(slug)) fail(where, `tag "${slug}" is not a slug`);
    }
    if (filled(q.prompt)) {
        const hash = hashOf(type, q.prompt, q.options);
        if (seen.has(hash)) fail(where, `same question as #${seen.get(hash) + 1}`);
        seen.set(hash, i);
    }
});

if (errors.length) {
    console.error(`Not written. Fix these in ${input}:\n- ${errors.join('\n- ')}`);
    process.exit(1);
}

const sql = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);
const classId = `(SELECT id FROM class WHERE name = ${sql(file.class)})`;
const subjectId = filled(file.subject) ? `(SELECT id FROM subject WHERE name = ${sql(file.subject)} AND class_id = ${classId})` : 'NULL';
const chapterId = (n) => (n ? `(SELECT id FROM chapter WHERE name = ${sql(chapters[n - 1])} AND subject_id = ${subjectId})` : 'NULL');

const lines = [
    `INSERT INTO class (name, position) VALUES (${sql(file.class)}, coalesce((SELECT max(position) FROM class), 0) + 1)
ON CONFLICT (name) DO NOTHING;`,
];
if (filled(file.subject)) {
    lines.push(`INSERT INTO subject (class_id, name, position)
VALUES (${classId}, ${sql(file.subject)}, coalesce((SELECT max(position) FROM subject WHERE class_id = ${classId}), 0) + 1)
ON CONFLICT (class_id, name) DO NOTHING;`);
}
chapters.forEach((name, i) => lines.push(
    `INSERT INTO chapter (subject_id, name, position) VALUES (${subjectId}, ${sql(name)}, ${i + 1})
ON CONFLICT (subject_id, name) DO NOTHING;`));
// A tag missing from tagNames must already exist in D1, or its link is skipped.
// Board slugs (dhaka-board, all-boards) get the board category; any other new tag is custom.
for (const [slug, name] of Object.entries(tagNames)) {
    const category = /-board$|^all-boards$/.test(slug) ? 'board' : 'custom';
    lines.push(`INSERT INTO topic (slug, name, category) VALUES (${sql(slug)}, ${sql(name)}, ${sql(category)}) ON CONFLICT (slug) DO NOTHING;`);
}
for (const q of file.questions) {
    const type = q.type ?? 'mcq';
    const hash = hashOf(type, q.prompt, q.options);
    lines.push(`INSERT INTO question (question_hash, question_type, prompt, options_json, answer, explanation,
                      answer_origin, answer_source_url, class_id, subject_id, chapter_id)
VALUES (${sql(hash)}, ${sql(type)}, ${sql(q.prompt.trim())}, ${type === 'mcq' ? sql(JSON.stringify(q.options)) : 'NULL'},
        ${sql(q.answer)}, ${sql(q.explanation.trim())}, ${sql(q.answerSourceUrl ? 'published' : 'worked')},
        ${sql(q.answerSourceUrl ?? null)}, ${classId}, ${subjectId}, ${chapterId(q.chapter)})
ON CONFLICT (question_hash) DO NOTHING;`);
    for (const slug of q.tags ?? []) {
        lines.push(`INSERT INTO question_topic (question_id, topic_id)
SELECT q.id, t.id FROM question AS q, topic AS t WHERE q.question_hash = ${sql(hash)} AND t.slug = ${sql(slug)}
ON CONFLICT DO NOTHING;`);
    }
}

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, lines.join('\n') + '\n', 'utf8');
const tagged = file.questions.filter((q) => q.tags?.length).length;
console.log(`Wrote ${output}: class "${file.class}", subject "${file.subject ?? '-'}", ${chapters.length} chapters, `
    + `${file.questions.length} questions (${tagged} tagged), ${Object.keys(tagNames).length} tags.`);
