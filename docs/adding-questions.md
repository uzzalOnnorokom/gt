# Adding questions to Exam Ghor

This is the procedure for turning pasted questions into questions on the live site. A model following it should not need to write SQL. The model writes one JSON file, `scripts/add-questions.mjs` checks it and turns it into SQL, and Wrangler runs that SQL.

There is a second way, for people rather than models: upload an Excel file on the site (Question bank → Excel import) and approve the rows on the review page. Use the steps below when the user pastes questions into the chat.

Working directory for every command: `d:\documents\govt-it-exam-app`. Shell: Git Bash. Put `CI=1` in front of every `wrangler` command so it never waits for a prompt.

## Rules

1. **Never change or delete existing data.** Only add. The SQL the script writes only inserts, and skips anything that already exists.
2. **Ask instead of guessing** the class or subject name when the paste does not make it clear and nothing similar exists yet. Chapters can be taken from the paste.
3. **Keep the user's answer.** If an answer looks wrong to you, still use it, but tell the user which question and why. Never change it silently.
4. **Run the SQL locally first, then remote.** Check the counts after each run.
5. **Use files, never inline text.** Never put question text inside a bash command. Bangla text, quotes and backticks get mangled by the shell. Write the JSON with the file-writing tool.

## Step 1: Read the paste

Split the paste into questions. For each question, find:

| Part | Example in the paste | What to keep |
|---|---|---|
| Chapter heading | `৩য় অধ্যায়: অর্থের সময়মূল্য` | The whole heading, exactly, as the chapter name |
| Question number | `৭.` | Drop it |
| Question text and source | `বার্ষিক ১০% চক্রবৃদ্ধি সুদে … হবে? (সিলেট বোর্ড ২০২৩)` | Keep the text **with** the source in brackets at the end |
| Options | `ক) ১২০ টাকাখ) ১২১ টাকা…` | Each option's text **without** the `ক)` / `A)` label |
| Correct answer | `সঠিক উত্তর: খ) ১২১ টাকা (ব্যাখ্যা: …)` | The option text only (`১২১ টাকা`). Any note after it is material for the explanation |

Pasted text often has no line breaks, so `…ব্যয় হ্রাসসঠিক উত্তর: খ)…` runs together. Split on the option labels `ক) খ) গ) ঘ)` (or `A) B) C) D)`) and on `সঠিক উত্তর:`.

Also remove Markdown formatting such as `**bold**` and `*italic*`.

**Formulas.** The site shows text as it is and does not render LaTeX or Markdown. Rewrite formulas as plain Unicode text, the same way in the prompt, the options, the answer and the explanation:

| Pasted | Write |
|---|---|
| `$FV = PV \times (1 + i)^n$` | `FV = PV × (1 + i)ⁿ` |
| `$(1 + i/m)^m - 1$` | `(1 + i/m)ᵐ - 1` |
| `$(1 + i)^{-n}$` | `(1 + i)⁻ⁿ` |
| `$(1.10)^2$`, `^3`, `^1` | `(1.10)²`, `³`, `¹` |
| `\frac{a}{b}` | `a / b`, with brackets where needed: `[1 - (1 + i)⁻ⁿ] / i` |
| `\approx`, `\div` | `≈`, `/` |
| `FVIF_{10\%, 2}` | `FVIF (10%, 2)` |

Leave no `$`, `\`, `^` or `{}` behind. Check the calculations in calculation questions, and tell the user if an answer is wrong.

The script checks this for you. It refuses to write SQL while any text still has a LaTeX command (`\frac`, `\times`, `\text`…), `^{…}` or `_{…}`, a `$…$` span holding `\` or `^`, Markdown `**bold**` or a `##` heading, and it names the question and the field. A bare caret such as `x^2` only gets a warning, because code questions use `^` for XOR. Code such as `${name}`, `2**3`, `$a = $b` or `$HOME` passes. Fix the text rather than bypassing the check; pass `--allow-markup` only when a question really is about such text, for example a question about LaTeX itself.

**Code.** For a question about a program (C output tracing and the like), put the sentence first, then a blank line, then the code with one statement per line and its indentation, written with `\n` in the JSON:

```json
"prompt": "What does the following C code print?\n\nint x = 0;\nwhile (x < 50)\n    x += 3;\nprintf(\"%d\", x);"
```

The site shows lines like these in a code box with a fixed-width font. Code squeezed into the sentence ("What is the output? int i; if (…) …") shows as an ordinary paragraph. Short code inside a sentence or an option can go in backticks, `` `x++` ``, which shows in a code font. A diagram drawn with characters (a tree, a table) goes on its own indented lines too, so it keeps its shape.

A question that refers to the one before it, such as one starting "এর বিপরীতে…", must name what it means ("বুল মার্কেটের বিপরীতে…"). Exams shuffle questions, so the earlier question will not be next to it.

## Step 2: Check what already exists

```bash
CI=1 npx wrangler d1 execute govt-it-exam --remote --json --command "SELECT k.name AS class, s.name AS subject, h.position, h.name AS chapter FROM class k LEFT JOIN subject s ON s.class_id = k.id LEFT JOIN chapter h ON h.subject_id = s.id ORDER BY k.position, s.position, h.position"
CI=1 npx wrangler d1 execute govt-it-exam --remote --json --command "SELECT slug, name FROM topic ORDER BY slug"
```

- If the class, subject or a chapter already exists, copy its name **character for character**. The script matches by exact name, so a different spelling creates a second one.
- If the user named a class or subject (for example "Class 11"), use that name.
- If the subject is not named, work it out from the chapter names (for example HSC "ফিন্যান্স, ব্যাংকিং ও বিমা ১ম পত্র"). Tell the user which name you chose. They can rename it on the Subjects page.

## Step 3: Write the explanation for each question

- In the language of the question. Most questions are in Bangla.
- One or two short sentences: why the answer is right. Add why a tempting wrong option is wrong only if that is short.
- For a calculation, show the formula with the numbers: `ভবিষ্যৎ মূল্য = ১০০ × (১ + ০.১০)² = ১২১ টাকা।`
- Use the note from the paste (`ব্যাখ্যা: …`) if there is one.
- Do not invent facts, dates or numbers you are not sure of.

Students see the explanation only after they finish an exam. The question bank pages are visible to admins only.

## Step 4: Write the JSON file

Save it as `build/questions-<short-name>.json`. The `build/` folder is not committed. Full example: [examples/class11-finance.json](examples/class11-finance.json).

```json
{
  "class": "Class 11",
  "subject": "ফিন্যান্স, ব্যাংকিং ও বিমা ১ম পত্র",
  "chapters": [
    "১ম অধ্যায়: অর্থায়নের সূচনা",
    "২য় অধ্যায়: আর্থিক বাজারের আইনগত দিক"
  ],
  "tagNames": {
    "dhaka-board": "ঢাকা বোর্ড"
  },
  "questions": [
    {
      "chapter": 1,
      "prompt": "অর্থায়নের প্রধান লক্ষ্য কী? (ঢাকা বোর্ড ২০২৩)",
      "options": ["মুনাফা সর্বাধিকরণ", "সম্পদ সর্বাধিকরণ", "বিক্রয় বৃদ্ধি", "ব্যয় হ্রাস"],
      "answer": "সম্পদ সর্বাধিকরণ",
      "explanation": "আধুনিক অর্থায়নের লক্ষ্য শেয়ারহোল্ডারদের সম্পদ, অর্থাৎ শেয়ারের বাজারমূল্য সর্বাধিক করা।",
      "tags": ["dhaka-board"]
    }
  ]
}
```

| Field | Required | Meaning |
|---|---|---|
| `class` | yes | Class name. Created if missing |
| `subject` | no | Subject name in that class. Created if missing. Leave it out for a class without subjects |
| `chapters` | no | Chapter names, **in book order**. Created if missing. Needs `subject` |
| `tagNames` | no | Tags to create, as `slug: name`. Slugs use lowercase English letters, digits and hyphens. An existing tag is only listed in a question's `tags` |
| `questions[].chapter` | no | **Number** of the chapter in the `chapters` list, starting at 1 |
| `questions[].type` | no | `"mcq"` (default) or `"written"` |
| `questions[].prompt` | yes | Question text, with the source in brackets at the end |
| `questions[].options` | MCQ | 2 to 8 option texts, without `ক)` labels |
| `questions[].answer` | yes | MCQ: exactly one of the option texts. Written: the answer |
| `questions[].explanation` | yes | Short explanation (step 3) |
| `questions[].tags` | no | Tag slugs |
| `questions[].answerSourceUrl` | no | Link to a published answer, if there is one |

### Board tags

When a prompt ends with a board and year, such as `(ঢাকা বোর্ড ২০২৩)`, tag it with the board. These tags exist on the live site:

| Board | Slug |
|---|---|
| ঢাকা বোর্ড | `dhaka-board` |
| রাজশাহী বোর্ড | `rajshahi-board` |
| কুমিল্লা বোর্ড | `cumilla-board` |
| যশোর বোর্ড | `jashore-board` |
| চট্টগ্রাম বোর্ড | `chattogram-board` |
| সিলেট বোর্ড | `sylhet-board` |
| বরিশাল বোর্ড | `barishal-board` |
| দিনাজপুর বোর্ড | `dinajpur-board` |
| ময়মনসিংহ বোর্ড | `mymensingh-board` |
| সকল বোর্ড | `all-boards` |

For a board not in this table, such as মাদ্রাসা বোর্ড, add it to `tagNames` with a new slug ending in `-board` (`madrasah-board`). The script gives a slug ending in `-board` the board category; every other new tag is created as custom, and an admin can change its category on the Tag page.

## Step 5: Turn the JSON into SQL

```bash
node scripts/add-questions.mjs build/questions-finance.json build/add-questions.sql
```

- If it prints `Not written. Fix these…`, fix each listed item in the JSON and run it again. The usual causes are:
  - an answer that is not exactly an option, often because the `খ)` label was left in;
  - a chapter number out of range;
  - the same question twice.
- If it prints `Wrote build/add-questions.sql: …`, check that the numbers match the paste.

## Step 6: Add to the local database and check

```bash
CI=1 npx wrangler d1 execute govt-it-exam --local --file build/add-questions.sql
CI=1 npx wrangler d1 execute govt-it-exam --local --json --command "SELECT h.position, h.name, count(q.id) AS questions FROM chapter h JOIN subject s ON s.id = h.subject_id LEFT JOIN question q ON q.chapter_id = h.id WHERE s.name = 'SUBJECT NAME' GROUP BY h.id ORDER BY h.position"
```

Replace `SUBJECT NAME` with the subject. Each chapter's count should match the paste.

## Step 7: Add to the live database and check

Count first, then run, then count again:

```bash
CI=1 npx wrangler d1 execute govt-it-exam --remote --json --command "SELECT count(*) AS n FROM question"
CI=1 npx wrangler d1 execute govt-it-exam --remote --file build/add-questions.sql
CI=1 npx wrangler d1 execute govt-it-exam --remote --json --command "SELECT count(*) AS n FROM question"
```

The second count should be the first plus the number of questions in the JSON. If it grew by less, some questions were already on the site and were skipped. That is safe, but tell the user how many. Then run the per-chapter query from step 6 with `--remote`.

## Step 8: Report to the user

Say briefly, in the user's language:

- where the questions went (class → subject → chapters, with counts);
- which tags were added;
- any name you chose yourself;
- any answer you think is wrong;
- any question skipped as already present.

## Things that go wrong

| Problem | Cause | Fix |
|---|---|---|
| A second subject or chapter with a slightly different name | The name was not copied exactly from step 2 | Rename or delete it on the site (Subjects page). Next time copy names exactly |
| Bangla text broken or `command not found` | Text was put inside a bash command | Write files with the file tool, and pass only file paths to bash |
| `wrangler` waits forever | It asked a question | Put `CI=1` in front |
| Question shows but has no tag | The tag slug is in neither `tagNames` nor on the site | Add it to `tagNames` and run steps 5–7 again. Nothing gets added twice |
| Need to undo | — | Do not delete by SQL. Ask the user. An admin can archive questions on the site, and a backup of the live database is in `d:\documents\govt-it-exam-backups` |
