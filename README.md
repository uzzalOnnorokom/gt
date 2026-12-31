# পরীক্ষাঘর · Exam Ghor

Signed-in users create timed MCQ exams from a question bank organised by class, subject and chapter, take them, and review their history and topic accuracy. It started with Bangladesh government IT recruitment questions. The UI is in Bangla and English.

Everything runs on Cloudflare's free plan: one Worker serves the React app and the Hono API (`/api/*`, `/auth/*`), and D1 holds the questions and the users' exams. Sign-in uses Google OAuth; the session is a signed cookie.

The questions come from `../govt-it-question-bank`. `migrations/0001_question_bank.sql` and `migrations/0002_exams.sql` are copies of its `schema.sql` and `exam-schema.sql`.

## Run locally

Needs Node.js 22.19 or newer.

1. `npm install`
2. Open `.dev.vars` and set `GOOGLE_CLIENT_SECRET` to the client secret from Google Cloud. `SESSION_SECRET` is already filled with a random value. This file is git-ignored.
3. Create the local database and load the questions:
   ```powershell
   npm run db:migrate:local
   npm run db:sync:local
   ```
4. `npm run dev`, then open http://localhost:8787.

The Google client must list `http://localhost:8787/auth/google/callback` as an authorized redirect URI. While the Google app is in Testing, only its test users can sign in.

## Who can sign in

Only admins and the emails on the allowed list can sign in. The main admins are the emails in `ADMIN_EMAILS`; they are always allowed and cannot be changed from the website. On a user's page (Admin → Users) an admin can also make any allowed email an admin, or take that back (migration `0023`, `allowed_email.is_admin`, `PUT /api/admin/allowed-emails/<email>/admin`). Such an admin has every right a main admin has, including making other admins; nobody can take away their own admin, and an admin is removed from the list only after they stop being one. A new admin's offline code is removed, since admins open the app with Google.

Admins manage the allowed list under **Admin → Users**: add emails in bulk, see who has signed in, or remove someone. A removed user is signed out on their next request. Their exams and results are kept. Only emails Google has verified count, both for the list and for admins.

**Change** in an email's Classes column limits that user to the ticked classes (`allowed_email_class`, migration `0011`). They create exams in those classes only. Their exam list, history, attempts, reports and progress leave out exams and questions of other classes. An email with no classes ticked may use every class, and admins always see everything. `classScope()` in `src/worker/session.ts` applies the rule. In the app the routes run on the phone, which holds the whole bank, so the classes come from the server's `/api/me` instead.

## Classes, subjects and chapters

Every question belongs to one class, such as "Govt IT Exam" or "Class 11". It can also belong to one subject of that class and one chapter of that subject. Topic tags and source exams work across all classes. Database triggers keep these levels consistent: a question needs a class, its subject must be in that class, and its chapter must be in that subject.

Each level has its own page under **Question bank**:

- **Classes** lists the classes. Opening a class shows its subjects.
- **Subjects** lists subjects and can be filtered by class.
- A subject's own page lists its chapters.

Admins add, rename and delete on these pages. A class, subject or chapter can only be deleted when it is empty and no live exam uses it. On the Questions page, admins can tick questions and use **Move** to give them a new class, subject and chapter, up to 100 at a time.

Creating an exam requires a class. Subjects, chapters, topics and sources are optional filters. The Excel import also reads `class`, `subject` and `chapter` columns, and the upload form sets the default class and subject.

Migration `0006` put the original 1,166 questions in "Govt IT Exam". It gave each one of 16 subjects based on its topic tags, and left chapters empty. The local-bank sync adds new questions to "Govt IT Exam" (or the class given with `--class`). Each new question gets the subject that most questions with the same tags already have.

## Question bank pages and admins

The sidebar's Question bank section lists questions, classes, subjects, topics and source exams. Admins see all of it. Other users see only the menus an admin ticked on their user page (see below), because it shows answers and explanations; the server refuses the other requests. The one exception is the class tree (names and counts only), which every signed-in user needs to create an exam. Questions can be filtered by text, class, subject, chapter, type, topic, source exam or unknown source.

**Menu permission.** On a user's page (**Admin → Users → open**) an admin ticks the question bank menus that user may use: Questions, Class, Subject, Topic, Tag, Source exams, Add questions and Concept (`allowed_email_menu`, migrations `0013` and `0014`). A ticked menu gives everything in it: seeing, adding, editing and deleting. Subject also covers that subject's chapters and topics, and Questions covers making a tag from a question's page. Lists that other pages pick from (tags, source exams) are readable with any menu. If the user is limited to some classes, they see and change only those classes there too; they cannot add a class, and names of other classes count as unknown in Add questions. Users and Sync are never given out, and only admins change menus. `menusFor()` in `src/worker/bank.ts` maps each request to its menus.

Admins can also add, edit and delete. List admin Google emails, separated by commas, in `ADMIN_EMAILS` in `wrangler.jsonc`, then restart `npm run dev` or redeploy. Only emails that Google has verified count.

- **Questions:** deleting a question archives it. Archived questions are not drawn into new exams, but past results keep them, and they can be restored. After a question has appeared in an exam, its type and options are locked. Its wording, answer, explanation, topics and sources can still change, and a changed answer re-scores past attempts.
- **Source exams:** the list shows the latest added or changed first, 10 a page (the page size can change). The link is optional; an exam without one is stored with an empty `source_url` (the column has no CHECK) and shows no "see source" link. A question's own link to a source is optional too.
- **Topics:** the slug is fixed after creation; the name can change. A topic used by an exam cannot be deleted. Deleting a topic removes its tag from questions.
- **Source exams:** a source exam that still has questions, or is used by an exam, cannot be deleted. Its `exam_key` is fixed after creation.

### Print or save as PDF

The **PDF** button on the Questions page opens the questions that match the current filters as a paper layout, in class, subject and chapter order. Each PDF holds one part of 50, 100 (the default) or 200 questions, numbered from 1, and the admin picks the part, so a large result becomes several PDFs. The admin can set the heading, put answers under each question, in an answer key at the end, or leave them out for a question paper, and choose whether to include explanations and subject and chapter headings. **Print / Save as PDF** opens the browser's print dialog, where "Save as PDF" makes the file. The browser lays out the text, so Bangla prints correctly without a PDF library or embedded font. The data comes from `GET /api/bank/questions/print?size=100&page=2`, one part per request, with the same filters as the question list.

## Add questions from pasted text

[docs/adding-questions.md](docs/adding-questions.md) is the step-by-step procedure, written for an AI model or a person. The model writes a JSON file; `node scripts/add-questions.mjs <file.json>` checks it and writes insert-only SQL, which is run locally and then against the live database. [docs/examples/class11-finance.json](docs/examples/class11-finance.json) is a full example.

## Add questions with markup or the form

Question bank → **Add questions** has three tabs: Markup, Form and Excel.

- **Markup:** a text box for questions in a simple plain-text format. The rules are in [docs/markup-guide.md](docs/markup-guide.md) and under "Markup rules" on the page. The format is lenient, so AI output with Markdown bold or `**সঠিক উত্তর:**` pastes as it is. **Copy the AI guide** puts the rules on the clipboard together with the site's current classes, subjects, chapters and tags, ready to give to Gemini or another model.
- **Class and kind:** the markup tab starts with the class and MCQ / Written. Together they pick the AI guide (`src/client/markupGuide.ts`): Govt IT Exam has its own MCQ and written guides (recruitment exams, mostly English); every other class gets the academic ones (boards, ক খ parts). Each guide holds only its own kind's rules and examples, and the copied names are only the chosen class's subjects and chapters: tag slugs and source exam keys get two examples each (the most used tags, the newest exams), not their long lists, and the AI writes `@tags:` and `@source:` (or a board in brackets) only when the given questions name them, never adding its own; the rest are set on the site after saving. Questions whose text names no `@class:` go into the chosen class.
- **Written questions in markup:** a question without options is written. Its answer may run over several lines after `উত্তর:`, with `- ` or numbered points, until the explanation; a blank line ends it. A question in parts (ক) খ) …) takes `@type: লিখিত` after its first line, so the parts stay in the prompt instead of becoming options; `@type: লিখিত` before the questions applies to all of them. A written answer may be up to 5000 characters (2000 for an MCQ).
- **Form:** each question is a card with a question box, options with a radio button for the correct one, an explanation, and per-question tags and chapter. Enter in the last option adds an option; Ctrl+Enter adds a question.
- **Excel:** the import described below.

**Preview** shows every question as the site will show it, with what saving would do:
- **will be added**
- **already in the bank**, or the same as a question above it
- **has errors**: for example an answer that matches no option, LaTeX or Markdown left in, or a class, subject, chapter, tag or source exam the site does not have
- **with a warning**: for example a question that refers to another one

Names are never created: an unknown name stops the question. The page suggests the closest existing name and can replace it everywhere in the text. **Save** adds only the good questions, straight to the bank, 25 per request. It asks first when some will be left out. Drafts are kept in the browser until cleared.

Both tabs turn questions into rows of named cells, like Excel rows. `src/client/questionMarkup.ts` reads the markup. The server reads the cells with the Excel import's own code, through `POST /api/bank/drafts/check` and `/save` (`src/worker/drafts.ts`). The tabs convert into each other: **Open in the form** and **Show as markup**. Saved questions reach students' apps after the next Publish.

## Pictures in questions and concepts

The question form (prompt, written answer, explanation), the Add questions form, and the concept form have an **Add picture** button under each text box. It takes a picture from a file, a drop, or a copied image (Ctrl+V or **Paste**); a box dragged over it keeps only that part, and the size is Small, Medium, Large or Full width, with an optional caption. The page crops, shrinks (at most 1600 px) and encodes it (WebP, else JPEG) before uploading (`POST /api/bank/media`, for the Questions, Add questions and Concept menus), and puts a line `![caption](img:KEY){size}` where the cursor was. The pictures in a text are listed under its box, where their size can be changed or they can be taken out.

Pictures are kept in the R2 bucket `examghor-media` (binding `MEDIA`), with a row each in `media` (migration `0019`), and served at `/api/media/<key>` to anyone with the key, cached for a year, so they show in the app too (from the site, so not offline). `QuestionText` draws the line as a figure at its size, wherever questions and concepts appear. The picture dialog is rendered in the page's body (a portal), outside the form around the text box.

A picture taken out with ✕ is deleted from R2 and `media` (`DELETE /api/bank/media/<key>`), unless a saved question (archived ones too), concept or passage still shows it (409); such a picture goes when that text is saved without it, or when a concept or an unsat passage is deleted (`dropUnusedMedia` in `src/worker/media.ts`). A deleted picture is answered 404 from the table, without asking R2.

## OCR of question papers

Add questions has a fourth tab, **OCR** (`#/bank/add?tab=ocr`), for photos of question papers. Nothing reaches the bank from it.

- **Reading** runs Tesseract in the browser (tesseract.js 5) with tessdata_best `ben` + `eng`, the same data as the desktop Bangla OCR app. `ocr-data/tessdata/` holds the language data (replace a file with a custom-trained one, and raise `DATA_VERSION` in `src/client/ocr/engine.ts` so browsers drop their cached copy); a Vite plugin (`ocrAssets` in `vite.config.ts`) copies it and tesseract's worker and core into `public/ocr/` (not committed), so the site and the app serve them without a CDN. The first OCR downloads about 23 MB; the browser keeps it. Photos are greyed, upscaled when small and given a white margin; **Enhance** stretches the greys for dim photos, and ↻ turns a photo. Clicking a photo (or ✂) opens it to drag a box over the part to read; only that part is read, upscaled when small (`OcrPhotoEditor.tsx`, `crop` in `prepare`). ⧉ copies a photo to read another part of it. Photos come from files, dropping, Ctrl+V of a copied image, or the **Paste** button, which reads the clipboard itself (for phones and the app). The desktop app's Bangla fixes are in `src/client/ocr/clean.ts`.
- **Splitting** follows the class's rules (`src/client/ocr/extract.ts`); only Govt IT Exam papers have rules so far. Tesseract's lines are put back into rows, with the question-number column (left) and the marks column (right) joined to the text beside them. Questions start at numbers that follow the last one, or at a row with marks; a misread or cut-off number takes the next in order. Parts (A. B., a) b), i. ii.) stay in the question on their own lines; "N)" with no marks is taken as a misread part label. The paper's header gives the post, job ID, marks and time.
- **Batches** (one per set of photos) are kept in this browser's localStorage; photos are not kept. Each question can be edited, joined with the one above, split at the cursor, or deleted.
- **Send to Markup** puts the questions into the Markup tab as Govt IT written questions (`@class:`, `@type: লিখিত`), still without answers. **Copy for an AI tool** copies the Govt IT written guide with the class's names and source exam keys, a request to correct the OCR and write answers, and the questions.

## Concepts

A concept is a short lesson: a title and an explanation, placed like a question (a class, optionally a subject and chapter, and tags) and linked to the questions that test it (migration `0014`: `concept`, `concept_topic`, `concept_question`). Titles are unique within a class.

- **Everyone** reads the concepts of their classes under **Practice → Concept**. A concept's page shows how many questions are linked, and **Practise** makes a fixed exam of its linked MCQs (`conceptId` on `POST /api/exams`) and starts it. Students never see the linked questions' answers on the concept page.
- **The Concept menu** (Question bank → Concept) writes concepts with a form or in markup (`## title` lines and their text; see `src/client/conceptMarkup.ts`). On the markup page the admin picks the class, subject, chapter and tags for the pasted concepts, so the guide copied for an AI tool holds no site names and stays short; `@class:` and the other `@` lines in the markup still override the picker. The page also takes what AI tools tend to produce: the whole answer in one code block, and equations in `\( \)` or `\[ \]`. Both previews (questions and concepts) hold back equations KaTeX cannot read, or fractions that lost their braces when copied (`brokenMath` in `src/client/questionText.tsx`). As with questions, unknown names are never created. A concept's page links questions by searching the class's questions; a question's page links concepts too (Questions menu). In the markup preview each concept can also pick existing questions the same way, and saving the concept links them (`PUT /api/bank/concepts/<id>/questions`).
- **The app** gets concepts in the change feed. The rebuilt `sync_change` (its table CHECK now lists `concept`) is renamed with `legacy_alter_table`, so the other tables' triggers keep writing to it. A concept's tags and questions travel with it. An app updated from a version without concepts reads the feed again from the start once (`src/local/db.ts`).

### Concept series

A series puts concepts of one class in reading order, like a short course (migration `0018`: `concept_series`, `concept_series_item` with each concept's position, and `concept_read`). A concept may be in several series.

- **Reading**: the concept list shows the series first, each with how much this user has read. A series page lists its concepts in order with ✓ for the read ones, **Start** or **Continue** (the first unread one), and a practice exam of every MCQ linked to its concepts (`seriesId` on `POST /api/exams`). A concept opened from a series (`?series=<id>`) shows the series and its place above it, and **Read, next** marks it read (`POST /api/concepts/<id>/read`) and opens the next. Opened on its own, it says which series it is in.
- **Related concepts**: every concept page lists up to five concepts of its class sharing the most tags, or else those of its chapter, or else its subject. Nobody has to link them.
- **The Series menu** (Question bank → Series, shown to whoever has the Concept menu) makes and orders series (**New series**; ↑ and ↓ order them, and subject, chapter and tag filters narrow the concepts to add), and the markup page can put the concepts it saves, in their pasted order, into a new series or at the end of one; pasted concepts that are already in the bank take their place too. Deleting a concept takes it out of its series; deleting a series keeps its concepts.
- **The app** gets series in the change feed (`sync_change` is rebuilt again for its CHECK); a series' order travels with it. An app updated from a version without series reads the feed again from the start once. What a student has read stays on the device where they marked it. Older apps ignore the series in the feed.

## Written exams

An exam is either MCQ or written, never both (migration `0017`: `exam.question_type`, `exam.timed`, `attempt_question.self_mark` and `answer_viewed_at`). The triggers check that every question of an exam has the exam's type.

A written question's explanation is optional (an MCQ still needs one). The question table's CHECK (migration 0001) requires a non-empty explanation and cannot change without rebuilding the table under its cascading links, so a written question saved without one stores `NO_EXPLANATION` (`—`, `src/shared/types.ts`); the Worker sends it on as an empty explanation (`shownExplanation`), so pages, the form and the app see none.

- **New exam** starts with the type. A written exam has no presets and no negative marking: a question count, and either no time limit or a time in minutes. Without a time limit the attempt stays open until the student finishes it, or closes by itself after 7 days.
- **Taking it**: each question shows its prompt only. **See answer** opens the answer and explanation (`POST /api/attempts/<id>/questions/<n>/reveal`, which records when; MCQ attempts get 404 there, so their answers stay hidden until the end). **Back to question** returns. Once the answer is seen, the student marks it knew, partly or missed; the triggers refuse a mark before the answer is opened, and on an MCQ.
- **Results**: the result page, History and the admin's list of app results show the marks instead of a score, with a Written tag. The Report and the topic stats count MCQ answers only.
- **Concepts** with linked written questions offer a second button that starts an untimed written exam of them.
- **The app** sends written attempts like any other, with `questionType`, `timed` and each question's mark and answer time. An upload without them (apps before 2.0) is a timed MCQ exam.

## English passages

English papers like HSC English Second Paper are built from passages, not single questions, so they live apart from MCQ and written questions (migration `0020`: `passage`, `passage_attempt`, `passage_attempt_item`; shared rules in `src/shared/passage.ts`). A passage has a class, a subject, optionally one of the subject's topics (Articles, Prepositions, Right form of verbs …), the paper it came from as a chapter of the subject ("Model Question 1") with its number there, an instruction, a text with blanks `[a] [b] …`, an optional box of words, and its marks. It is one of two kinds:

- **gap**: every blank has an answer. `|` separates accepted answers (`an | the`), `x` means no article (a typed ×, -, "none" count too), `...` splits the answer of a blank written twice (`what does ... look like`), and `~` marks a sample answer the student judges themselves (open clauses). Typed answers match ignoring case, spaces, curly quotes and a full stop at the end.
- **written**: narration, transformation, composition and the like: the text to work on and a model answer, which the student marks knew, partly or missed after submitting (full, half or no marks).

- **The Passages menu** (Question bank → Passages, a menu of its own on the Users page) lists passages by class, subject, topic and kind, and opens each to see it with its answers, edit it as markup, or remove it (archived if someone has sat it). **Add passages** has a Form tab (one passage at a time: chapter, topic, number, marks, instruction, an optional box, the text with a button that puts the next blank at the cursor, and an answer box for each blank found, with a Sample tick for open answers; `PassageForm.tsx`), a Markup tab where a chosen chapter and topic go to passages without `@chapter:` or `@topic:` and the topic picks a guide of that topic's format, rules and example only (`TOPIC_GUIDES` in `passageMarkup.ts`), (format in `src/client/passageMarkup.ts`: `=== <number>`, `@chapter:`, `@topic:`, `@type:`, `@marks:`, then `Q:`, `B:`, `P:`, `A:`) with a guide to copy for an AI tool, and an OCR tab. Dashes OCR left in a text (`(a) ------`, or dashes on a line starting `(c)`) become blanks; a blank whose label OCR garbled takes the next letter. A passage without `@topic:` gets the subject's topic its instruction names ("…with articles" → the topic read as Articles; each topic name is read the same way, so a subject's own names are kept), and the preview offers to make the chapters and topics the subject does not have yet (the Passages menu may make them). Passages repeating one in the bank (same kind, instruction and text) are not saved again.
- **OCR** of English papers reads in English only (`eng`) and splits by `extractEnglish` in `src/client/ocr/extract.ts`: "Model Question 01" starts a paper (the chapter "Model Question 1"), questions are numbered in order (one OCR missed is skipped when the next line starts an instruction), and the marks ("0.5x10=5", or a number closing the instruction line) end the instruction. Batches are kept apart from the question OCR's. Curled phone photos read poorly; the AI guide says the photo may be attached instead.
- **Practice → English** (everyone) sits a whole paper (every passage of a chapter, in number order), one random passage from each chosen topic, or picked passages, with no time limit or a time in minutes (the server ends a sitting whose time ran out, with what was saved). A passage with a box of words is sat by placing them: click a word, then a blank, and it moves there (a word in parts fills each part of its blank); click a placed word and it goes back to its place in the box. Typing and placing are saved every few seconds; answers are shown only after submitting. The result marks each blank right or wrong with the answer beside a wrong one, and lists the sample answers and written passages still to mark; marking them updates the score.
- **The app** does not have passages yet: `/api/passages` and `/api/bank/passages` always go to the site (`isLocalPath`), and the change feed leaves them out. The English page takes its class tree from the site too (`GET /api/passages/classes`: the subjects with passages; `?all=1` every subject, for the Passages menu), since the device's tree lacks what was made since its last sync.

## Import questions from Excel

Admins see **Excel import** under Question bank. The page lists the columns a file needs and has a downloadable template. Row 1 holds the column titles and each later row is one question, up to 500 per file.

The browser reads the `.xlsx` file and sends its rows in batches of 50. Rows wait in `question_import_row`, outside the question bank, until an admin reviews them. The review page flags these rows:

- **Problems**, such as an answer that matches no option. These must be fixed with Edit first.
- **Duplicates** of a bank question or of an earlier row.
- **Unknown values**, such as an unknown topic, which are left out.

Approving a row adds it to the bank. Approval goes 25 rows per request, to stay within the Free plan's 10 ms of CPU per request. Rejected rows can be reopened. Deleting an import removes its waiting rows, and approved questions stay.

Question tags can also be changed on a question's page without opening the full editor.

## Add questions from the local bank

Import into the question bank as its README describes, then run `npm run db:sync:local` or `npm run db:sync:remote`. The sync adds only what D1 lacks, matched by topic slug, `exam_key` and `question_hash`. It also adds links for new questions, topics and source exams. Anything already in D1 belongs to the website, so the sync never overwrites edits or archiving made there. To correct an existing question, use the website.

A topic or source exam deleted on the website comes back on the next sync if the local bank still has it, so delete it there too.

## Change feed for the Android app

The planned Android app keeps the question bank in a local database and downloads only what changed. Migration `0009` adds an `updated_at` column to `class`, `subject`, `chapter`, `topic`, `subject_topic`, `exam_origin` and `question`, which triggers set on every insert and update. The triggers also record each change in `sync_change`, one row per changed row with an increasing `seq` and `op` of `upsert` or `delete`. A new change to the same row replaces its entry, so the feed stays as long as the bank. A change to a question's tags, subject topics or sources counts as a change to the question.

`GET /api/sync/changes?after=<seq>&limit=<n>` returns the rows changed after `seq`, oldest first, up to 200 (or `limit`, at most 500). Changed questions come with all their link rows, which replace the old ones, and `deleted` lists removed ids. The app saves `next` and asks again while `more` is true. Starting from `after=0` returns the whole bank and the create-exam presets. Any signed-in user may read the feed, because the app keeps answers offline.

Students' apps get changes only after an admin approves them. Admins publish from Admin → Sync on the site or in the app. Each publish records a `seq` in `sync_release` (migration `0010`), and the feed stops there for students. Admins' own apps read the whole feed, so they can check edits on their phone before publishing. A student's app syncs each time it opens. An admin's app syncs only from the Sync page.

The Sync page shows when the waiting changes were made. An admin can publish only the changes made up to a chosen time; later ones keep waiting. Because `seq` grows with `changed_at`, this publishes everything up to one `seq`. A row edited again after the chosen time keeps waiting with its newer edit, and students keep the version they have.

### Holding one user's updates

On the Sync page, **Hold updates for a user** lists the allowed (non-admin) emails. A ticked user's app stops at the seq that was published when the hold began (`allowed_email.sync_hold_seq`, migration `0015`): later publishes reach everyone else but not them. Unticking clears the hold, and the app catches up on its next sync. Ticking again while held keeps the first point. Because the feed keeps only each row's latest change, a held user who installs the app afresh gets the bank up to the hold without rows changed after it.

### Results from the app

Exams taken in the app are stored on the phone. Each email on the Users page has its own page, at `#/admin/users/<email>`. There an admin sets the user's classes and decides whether the app sends that user's results to the site. The admin can also limit it to attempts started between two dates. Admins' own results are always sent. `GET /api/me` returns the rule as `resultUpload`, and the server checks it again on every upload.

The app sends each finished attempt that the rule allows, with its exam, to `POST /api/results/upload`. It does this when it opens and after each submitted attempt. The site stores them as new exams and attempts under its own ids, and they appear in the user's history and reports like any other. `device_upload` (migration `0012`) maps a random id for each install, plus the phone's exam or attempt id, to the site's row. A resent attempt therefore gets its first ids back instead of a second copy, and later attempts at the same exam join it.

On the phone, `local_upload` keeps the site's id for each sent exam and attempt. Attempts without a row there have not been sent yet. It is a separate table because the shared triggers do not let a finished attempt's row change. The site rejects attempts it can never take, for example ones with an unknown question or from a class the user may not use. The phone records those with id 0 and stops sending them.

The user's page also lists the results that arrived from the app, newest first. They can be filtered by the day they arrived (`GET /api/admin/uploads`). An admin can tick results and delete them from the site (`POST /api/admin/uploads/delete`). Deleting removes the attempts and their answers, and any exam from the app that has no attempts left. Attempts taken on the site are never touched. The phone keeps its copy and, having sent it once, does not send it again.

The app signs in by sending the ID token from the phone's Google sign-in to `POST /auth/google/token`, which returns a 90-day bearer token. The app sends that token as `Authorization: Bearer <token>`. CORS allows only the app's own origins.

### Offline mode

On a user's page an admin can make a 6-digit **offline security code** (`PUT /api/admin/allowed-emails/<email>/offline-code` with `{"action": "new"}` or `{"action": "clear"}`). The code stays readable to admins in `allowed_email.offline_code` (migration `0016`), next to a random salt and a PBKDF2-SHA-256 hash of the email and code (100,000 rounds, `src/shared/offlineCode.ts`). Admin emails have no code.

Each sync, by anyone on the phone, also fetches `GET /api/sync/offline-logins`: the salt and hash for every coded email that has signed in at least once, with the user that email opens as. The user has their classes and upload rule but no bank menus. The phone replaces its `local_offline_login` table with the list. The app's login page has an **Offline mode** button. It checks the email and code against that table on the phone, and the form waits a minute after five wrong codes. A matching code opens the app as that user, with no session on the site. The app then neither checks `/api/me` nor syncs nor sends results; it keeps doing so after it is reopened, until the user signs out. Exams taken offline wait on the phone and go to the site after a Google sign-in on that phone, as the upload rule allows. A new or removed code reaches a phone with its next sync.

Every synced phone holds every coded user's hash, and a 6-digit code can be found by trying every value against a copied hash. Treat the code as a convenience, and make a new one if a phone is lost.

### Local mode

In local mode the same React app runs on the device's own database. `src/local` runs SQLite WASM in a Web Worker and stores the file in the origin private file system. The worker applies the migrations in `migrations/`, then serves the Worker's own routes (`src/worker/api.ts`, the bank reading routes, and deleting attempts and exams) over a small D1 stand-in (`src/local/d1.ts`). Exams, attempts and reports therefore use the same SQL as the site.

The bank's pages (`#/bank/…`), for someone who edits the bank, read the class tree, tags and source exams from the site as well (`serverFirst` in `src/client/api.ts`), and the device's copy only offline, so a subject, chapter or topic made since the last sync shows at once; practice pages keep the device's tree, which matches its questions.

`src/client/local.ts` decides which requests stay on the device. Changes to the bank, imports, who may sign in, `/api/me` and the change feed always go to the server.

When the site answers `not_allowed` because the user was taken off the allowed list, the device empties its database: the bank, exams, attempts and unsent results. It also forgets the user. This happens on any request, and on a refused sign-in in the app. An expired sign-in (`unauthorized`) only signs the user out and keeps the data.

The Android app always runs in local mode. To try local mode in a browser, set `localStorage['examghor.local'] = '1'` and reload.

On the device, triggers that only the server needs are dropped: the change-feed triggers and the placement checks. Foreign keys are switched off while a feed page is applied, because a question can arrive before its renamed chapter.

## Desktop app (Windows installer)

`desktop/` is an Electron app that wraps the same React build, like the Android app: the question bank on the computer, synced from the site, results uploaded, offline codes. `npm run desktop:build` installs the desktop folder's own Electron tooling (kept out of the site's dependencies, so Cloudflare's builds never download it), builds the web app, copies it into `desktop/web` and makes `release/desktop/ExamGhor-Setup-<version>.exe` with electron-builder (`desktop/electron-builder.yml`; raise `version` in `desktop/package.json` for each release). The installer is not code-signed, so Windows SmartScreen warns on first run ("More info" → "Run anyway"). `npm run desktop:dev` runs it from source.

- **Pages** are served from the app at `examghor-app://app` (a fixed, secure origin, so OPFS and stored data work), and requests go to the site with a bearer token. The Worker's CORS allows that origin.
- **Install folder**: the installer asks for it. **Data folder**: on first start the app asks where to keep its data (default `Documents\ExamGhor Data`); everything it keeps (the local database in OPFS, localStorage, caches) is a browser profile in `<data folder>\profile` (`session.fromPath`). **Data folder** under the menu shows the folder and its size, opens it, or moves it: the app quits, copies the profile to the new folder on the next start, removes the old one and opens from the new place. The folder's location is kept in `%APPDATA%\ExamGhor\desktop.json`.
- **Signing in**: Google does not sign in inside an app's own window, so the app opens `/auth/google/login?desktop=<challenge>` in the browser (the challenge is the SHA-256 of a secret the app keeps). After Google, the site stores a one-time code (migration `0022`, `desktop_sign_in`, five minutes) and opens `examghor://signed-in?code=…`; the installed app is that link's handler, and trades the code and its secret for a bearer token at `POST /auth/desktop/token`.
- `EXAMGHOR_SERVER`, `EXAMGHOR_DATA_DIR`, `EXAMGHOR_CONFIG` and `EXAMGHOR_TEST_SIGN_IN` point the app at a local server, a data folder and a config file, and skip the browser, for tests. Running Electron from a VS Code terminal needs `ELECTRON_RUN_AS_NODE` unset.

## Desktop app (installable web app)

The site also installs as a desktop app from Chrome or Edge (the browser's install icon, or **Install the app** under the menu and on the sign-in page; `src/client/pwa.ts`). It opens in its own window and works like the Android app: an installed window always runs in local mode (`display-mode: standalone` in `src/client/local.ts`), so the bank lives on the computer (SQLite in the browser's OPFS), syncs from the change feed, uploads results, and signs in offline with an offline code.

- `public/manifest.webmanifest` and `public/icon-192.png`, `icon-512.png` describe the app.
- The service worker `src/pwa/sw.js` is emitted as `/sw.js` by `pwaWorker` in `vite.config.ts`, with the build's own files to keep (`PRECACHE`) and a version from their hash; a new build installs anew and drops the old cache. Pages go to the network first and fall back to the cached app offline; built files come from the cache; the OCR data (`/ocr/`), pictures (`/api/media/`) and Google Fonts are kept once fetched; the rest of `/api/` and `/auth/` always go to the network. It is registered only in production builds and never inside the Android app.
- A browser tab without the `examghor.local` flag keeps working online as before; offline it shows the cached app.

## Android app

`android/` is a Capacitor 8 project (`capacitor.config.ts`, package `com.examghor.app`) that wraps the same React build. Inside the app, `src/client/native.ts` sends server requests to https://examghor.govt-it-exam.workers.dev with the bearer token. The login button there uses the phone's Google account through `@capgo/capacitor-social-login`, which asks Google for an ID token for the web client ID.

Google accepts the sign-in only from an APK signed with the key registered for the app's Android OAuth client in Google Cloud. That key is kept outside the repository, in `%USERPROFILE%\exam-ghor-signing`. Its `keystore.properties` holds `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Set `EXAMGHOR_SIGNING` to the file's path if it is elsewhere. Debug builds are signed with the same key. Every update must be signed with this key, or phones refuse to install it over the old app, so keep a backup.

To build the APK:

1. `npm run android:sync` builds the web app and copies it into `android/`.
2. Build with JDK 21. Android Studio's own JDK 25 is too new for Gradle 8.14:
   ```powershell
   $env:JAVA_HOME = 'C:\Users\OPL\.jdks\jdk-21.0.13.1+2'
   $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
   cd android; .\gradlew.bat assembleRelease
   ```
3. The APK is `android/app/build/outputs/apk/release/app-release.apk`. Raise `versionCode` and `versionName` in `android/app/build.gradle` for each new release.

Capacitor 8 is used because Capacitor 9's CLI needs Node.js 24.

## Deploy

The app is live at https://examghor.govt-it-exam.workers.dev. Every push to `main` deploys it through `.github/workflows/deploy.yml`. The workflow type-checks, applies new D1 migrations, builds and deploys. It needs the repository secret `CLOUDFLARE_API_TOKEN`: a Cloudflare API token with **Workers Scripts: Edit** and **D1: Edit**. To deploy without pushing, use **Actions → Deploy to Cloudflare → Run workflow**.

The first deployment was set up by hand with these steps:

1. `npx wrangler login`
2. `npx wrangler d1 create govt-it-exam`, then copy the printed `database_id` into `wrangler.jsonc`.
3. Create the tables and load the questions:
   ```powershell
   npm run db:migrate:remote
   npm run db:sync:remote
   ```
4. `npm run deploy`. Note the `https://examghor.<subdomain>.workers.dev` URL it prints.
5. Set the secrets. Each command asks for the value. Use a new random `SESSION_SECRET` for production:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET
   ```
6. In Google Cloud, under Google Auth Platform → Clients, add `https://examghor.<subdomain>.workers.dev/auth/google/callback` as a redirect URI. To let anyone sign in, choose Audience → Publish app.

## Free plan limits

D1's free plan allows about 100,000 row writes a day. Starting an attempt writes one row for each question. Answers are saved in batches every few seconds, and only changed answers are sent. A day therefore supports roughly a few hundred attempts. Attempts past their deadline are closed when their owner next loads the app.

Reads are limited to 5 million rows a day. When the limit is used up, every D1 query fails until 00:00 UTC, including sign-in. Bulk SQL that joins large tables once per row can use it up in one run, so check the cost before running it remotely. Since migration `0009`, each change to a question also writes a few `sync_change` rows. A first sync from the change feed reads about as many rows as the bank has, and later syncs read only the changed rows.

## Checks

`npm run typecheck` checks the Worker and the client. `npm run build` builds both.
