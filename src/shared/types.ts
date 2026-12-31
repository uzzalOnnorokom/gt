// Shapes shared by the Worker API and the React client.
import type { BlankResult, PassageBlank, PassageKind } from './passage';

/** Question bank menus an admin may give a user, each with everything in it. The Admin menu is never given. */
export const BANK_MENUS = ['questions', 'classes', 'subjects', 'subject-topics', 'topics', 'sources', 'add', 'concepts', 'passages'] as const;
export type BankMenu = (typeof BANK_MENUS)[number];

/**
 * classIds: the only classes the user may see, or null for all (admins, and users given no classes).
 * menus: the question bank menus the user may use; every one for admins.
 * resultUpload: which results the app sends to the site, or null when it sends none.
 */
export type User = {
  id: number;
  displayName: string;
  email: string | null;
  isAdmin: boolean;
  classIds: number[] | null;
  menus: BankMenu[];
  resultUpload: UploadRule | null;
};

/** An email that may sign in. The main admins come from ADMIN_EMAILS and have no addedAt; others may be made admins. */
export type AllowedEmail = {
  email: string;
  isAdmin: boolean;
  /** One of ADMIN_EMAILS: always an admin, not changed from the site. */
  mainAdmin: boolean;
  addedAt: string | null;
  addedBy: string | null;
  // The name of the account that signed in with this email, once someone has.
  userName: string | null;
  // The classes this email may use; empty for every class.
  classIds: number[];
  // The question bank menus this email may use.
  menus: BankMenu[];
  // Since when this email's app gets no bank updates (ISO), or null when it gets them.
  syncHeldSince: string | null;
  // Whether the app sends this user's results to the site, and for which time range (ISO; null = open).
  upload: { enabled: boolean } & UploadRule;
  // The 6-digit code for opening the app offline, or null when none is set.
  offlineCode: string | null;
};

/** One user who may open the app offline with their code: the code's hash and who they are then. */
export type OfflineLogin = { email: string; salt: string; hash: string; user: User };

// Class → subject → chapter. Every question has a class; subject and chapter are optional.

export type ChapterNode = { id: number; name: string; questionCount: number; mcqCount: number };
/** A topic of one subject; unlike a tag it belongs to that subject and its class. */
export type SubjectTopicNode = ChapterNode;
export type SubjectNode = {
  id: number;
  name: string;
  questionCount: number;
  mcqCount: number;
  chapters: ChapterNode[];
  topics: SubjectTopicNode[];
};
export type ClassNode = { id: number; name: string; questionCount: number; mcqCount: number; subjects: SubjectNode[] };

export type Topic = { id: number; slug: string; name: string; mcqCount: number; writtenCount: number };

export type Source = {
  id: number;
  year: number;
  organization: string;
  title: string;
  mcqCount: number;
  writtenCount: number;
};

export type Preset = { slug: string; name: string; questionCount: number; durationSeconds: number; isDefault: boolean };

export type Catalog = { topics: Topic[]; sources: Source[]; presets: Preset[] };

export type QuestionSetMode = 'fixed' | 'per_attempt';

export type NewExam = {
  title: string;
  /** Written exams show prompts only; the student opens each answer and marks it. Never mixed with MCQs. */
  questionType: QuestionType;
  /** false: no time limit (the attempt stays open for 7 days). durationMinutes is then ignored. */
  timed: boolean;
  questionCount: number;
  durationMinutes: number;
  negativeMarks: number;
  questionSetMode: QuestionSetMode;
  maxAttempts: number | null;
  classId: number;
  subjectIds: number[];
  chapterIds: number[];
  topicIds: number[];
  sourceIds: number[];
  /** Practise one concept: the exam is its linked questions of questionType, and the filters above are ignored. */
  conceptId?: number;
  /** Practise a concept series: the linked questions of all its concepts, like conceptId. */
  seriesId?: number;
};

export type ExamSummary = {
  id: number;
  title: string;
  questionType: QuestionType;
  timed: boolean;
  questionCount: number;
  durationSeconds: number;
  negativeMarks: number;
  questionSetMode: QuestionSetMode;
  maxAttempts: number | null;
  createdAt: string;
  attemptCount: number;
  activeAttemptId: number | null;
  className: string;
  subjects: string[];
  chapters: string[];
  topics: string[];
  sources: string[];
};

export type AttemptStatus = 'in_progress' | 'submitted' | 'expired';

export type AttemptResult = {
  attemptId: number;
  examId: number;
  examTitle: string;
  examType: QuestionType;
  status: AttemptStatus;
  startedAt: string;
  endedAt: string | null;
  timeTakenSeconds: number | null;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  fullMarks: number;
  score: number;
  /** A written attempt's own marks. */
  knewCount: number;
  partlyCount: number;
  missedCount: number;
};

/** examAttemptCount: every attempt at this exam, by anyone, so a delete can say what it removes. */
export type HistoryItem = AttemptResult & { userId: number; userName: string; examAttemptCount: number };

/**
 * One page of history, plus the exams attempted in view for the exam filter.
 * users is filled only for admins: everyone who has attempted an exam.
 */
export type HistoryPage = {
  items: HistoryItem[];
  total: number;
  page: number;
  pageSize: number;
  exams: { id: number; title: string; ownerName: string }[];
  users: { id: number; name: string; email: string | null }[];
  viewerId: number;
};

export type AttemptQuestion = {
  position: number;
  prompt: string;
  options: string[];
  selectedOption: string | null;
  markedForReview: boolean;
  /** Written questions: the student's mark, and whether the answer has been opened. */
  selfMark: SelfMark | null;
  answerViewed: boolean;
  // Present after the attempt has ended, or once a written question's answer has been opened.
  answer?: string;
  explanation?: string;
};

export type SelfMark = 'knew' | 'partly' | 'missed';

export type RevealedAnswer = { answer: string; explanation: string | null };

export type Attempt = {
  id: number;
  examId: number;
  examTitle: string;
  examType: QuestionType;
  /** false: no time limit; the deadline is only the 7-day limit and is not shown. */
  timed: boolean;
  /** Set when an admin is reviewing someone else's attempt. */
  ownerName: string | null;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string;
  serverNow: string;
  marksPerCorrect: number;
  negativeMarks: number;
  questions: AttemptQuestion[];
  result: AttemptResult | null;
};

export type AnswerChange = { position: number; selectedOption: string | null; markedForReview: boolean; selfMark?: SelfMark | null };

export type TopicPerformance = {
  slug: string;
  name: string;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
  accuracyPercent: number | null;
  /** When the user last finished an attempt with a question of this tag (ISO). */
  lastPractisedAt: string;
};

/** How a user (or everyone) did on one subject, chapter or topic, over finished attempts. */
export type ReportRow = {
  id: number;
  name: string;
  classId: number;
  className: string;
  /** The subject a chapter or topic belongs to; null for a subject row. */
  subjectId: number | null;
  subjectName: string | null;
  seenCount: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  accuracyPercent: number | null;
};

export type Report = {
  totals: { attempts: number; seenCount: number; correctCount: number; wrongCount: number; skippedCount: number };
  subjects: ReportRow[];
  chapters: ReportRow[];
  topics: ReportRow[];
  /** Filled only for admins: everyone who has finished an attempt. */
  users: { id: number; name: string; email: string | null }[];
};

/** One answer behind a report count: the question as shown, what was picked, and the key. */
export type ReportQuestion = {
  attemptId: number;
  examTitle: string;
  answeredAt: string;
  userName: string;
  prompt: string;
  options: string[];
  selectedOption: string | null;
  answer: string;
  explanation: string;
};

export type ReportQuestionPage = { items: ReportQuestion[]; total: number; page: number; pageSize: number };

export type ApiError = { error: string };

// Question bank

export type TopicCategory = 'board' | 'govt_it' | 'custom';
export const TOPIC_CATEGORIES: TopicCategory[] = ['custom', 'board', 'govt_it'];

export type BankTopic = {
  id: number;
  slug: string;
  name: string;
  category: TopicCategory;
  questionCount: number;
  mcqCount: number;
  examCount: number;
};

export type TopicInput = { slug: string; name: string; category?: TopicCategory };

export type BankSource = {
  id: number;
  examKey: string;
  year: number;
  organization: string;
  title: string;
  date: string | null;
  sourceUrl: string;
  questionCount: number;
  mcqCount: number;
  /** When it was last added or changed (D1 time), for listing the latest first. */
  updatedAt: string;
};

export type SourceInput = {
  year: number;
  organization: string;
  title: string;
  date: string | null;
  sourceUrl: string;
};

export type QuestionType = 'mcq' | 'written';
export type AnswerOrigin = 'published' | 'worked';
export type QuestionStatus = 'active' | 'archived';

export type QuestionListItem = {
  id: number;
  type: QuestionType;
  prompt: string;
  className: string;
  subjectName: string | null;
  chapterName: string | null;
  topics: string[];
  subjectTopics: string[];
  sourceCount: number;
  archived: boolean;
};

export type QuestionPage = { items: QuestionListItem[]; total: number; page: number; pageSize: number };

/** A question as the print (PDF) view shows it, with its answer and explanation. */
export type PrintQuestion = {
  id: number;
  type: QuestionType;
  prompt: string;
  options: string[] | null;
  answer: string;
  explanation: string;
  className: string;
  subjectName: string | null;
  chapterName: string | null;
};

export type PrintQuestionPage = { items: PrintQuestion[]; total: number; page: number; pageSize: number };

/** Question-bank tables in the sync feed, parents first, which is also the order the app applies them. */
export const SYNC_TABLES = ['class', 'subject', 'chapter', 'topic', 'subject_topic', 'exam_origin', 'question', 'concept', 'concept_series'] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];
export type SyncLinkTable =
  | 'question_topic' | 'question_subject_topic' | 'question_exam_origin' | 'question_exam_source' | 'question_unattributed_source'
  | 'concept_topic' | 'concept_question' | 'concept_series_item';

/**
 * One page of the change feed (GET /api/sync/changes?after=seq). Rows hold the database columns as they are.
 * For each question in rows.question, and each concept in rows.concept, links holds all of its link rows;
 * the app replaces the old ones.
 * deleted lists ids removed from each table. next is the seq to send as after for the following page.
 */
export type SyncPage = {
  after: number;
  next: number;
  more: boolean;
  rows: Record<SyncTable, Record<string, unknown>[]>;
  links: Record<SyncLinkTable, Record<string, unknown>[]>;
  deleted: Record<SyncTable, number[]>;
  /** The create-exam presets, sent only with the first page (after = 0). */
  presets: Record<string, unknown>[] | null;
  /** The classes the rows were picked for, in order, or null for every class. Absent from an older server. */
  scope?: number[] | null;
};

/** The admin's view of the app sync (GET /api/sync/status). pending counts changed rows not yet published. */
export type SyncStatus = {
  publishedSeq: number;
  publishedAt: string | null;
  publishedBy: string | null;
  latestSeq: number;
  pending: number;
  // When the oldest and newest waiting changes were made (ISO), or null when nothing waits.
  oldestPendingAt: string | null;
  newestPendingAt: string | null;
  // With ?until=: how many waiting changes were made by then and would be published.
  pendingUntil: number | null;
};

/** Which of a user's app results upload: attempts started from `from` to `to` (ISO; null leaves that end open). */
export type UploadRule = { from: string | null; to: string | null };

/** A finished attempt taken in the app, with its exam, sent to POST /api/results/upload. Times are D1 UTC text. */
export type ResultUpload = {
  deviceId: string;
  exam: {
    localId: number;
    title: string;
    classId: number;
    questionSetMode: QuestionSetMode;
    // Missing from apps before 2.0: an MCQ exam with a time limit.
    questionType?: QuestionType;
    timed?: boolean;
    questionCount: number;
    durationSeconds: number;
    marksPerCorrect: number;
    negativeMarks: number;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    maxAttempts: number | null;
    createdAt: string;
    archivedAt: string | null;
    subjectIds: number[];
    chapterIds: number[];
    topicIds: number[];
    sourceIds: number[];
    // A fixed exam's question set, in position order; empty for per-attempt exams.
    questionIds: number[];
  };
  attempt: {
    localId: number;
    status: 'submitted' | 'expired';
    startedAt: string;
    deadlineAt: string;
    endedAt: string;
    marksPerCorrect: number;
    negativeMarks: number;
    questions: {
      position: number;
      questionId: number;
      optionOrder: string[];
      selectedOption: string | null;
      answeredAt: string | null;
      markedForReview: boolean;
      selfMark?: SelfMark | null;
      answerViewedAt?: string | null;
    }[];
  };
};

/** A result one user's app sent to the site, as admins see it on that user's page. */
export type UploadedResult = {
  attemptId: number;
  examId: number;
  examTitle: string;
  status: AttemptStatus;
  startedAt: string;
  uploadedAt: string;
  questionCount: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  fullMarks: number;
  score: number;
  examType: QuestionType;
  knewCount: number;
  device: string;
};

export type UploadedPage = { items: UploadedResult[]; total: number; page: number; pageSize: number };

/** The site's ids for an uploaded attempt; `rejected` when the site cannot take it and the app should stop trying. */
export type UploadResult = { examId: number; attemptId: number } | { rejected: string };

export type QuestionOccurrence = { examOriginId: number; sourceUrl: string; locator: string };

export type QuestionInput = {
  classId: number;
  subjectId: number | null;
  chapterId: number | null;
  type: QuestionType;
  prompt: string;
  options: string[] | null;
  answer: string;
  explanation: string;
  answerOrigin: AnswerOrigin;
  answerSourceUrl: string | null;
  topicIds: number[];
  /** Topics of the question's subject; optional, and empty when the question has no subject. */
  subjectTopicIds: number[];
  sources: QuestionOccurrence[];
};

/** Why a question draft cannot be saved yet. */
export type QuestionProblem =
  | 'class' | 'chapter' | 'type' | 'prompt' | 'explanation' | 'answer' | 'options' | 'options_duplicate' | 'answer_not_option'
  | 'answer_origin' | 'answer_source_url' | 'answer_source_missing' | 'topics' | 'subject_topics' | 'sources';

// Excel import: rows wait for review and become questions only when approved.

export type ImportRowStatus = 'pending' | 'approved' | 'rejected';

/** A spreadsheet value the import could not match; the row can still be approved. */
export type ImportNote = {
  code: 'unknown_topic' | 'unknown_source' | 'unknown_type' | 'unknown_class' | 'unknown_subject' | 'unknown_chapter'
    | 'missing_class';
  value: string;
  // For markup: the existing name closest to an unknown one.
  suggestion?: string;
};

/** One question written in markup or the form, as cells like an Excel row (see src/client/questionMarkup.ts). */
export type DraftRow = { rowNumber: number; cells: Record<string, string> };

/** What saving a draft would do. A draft saves only with no problems, no notes but unknown_type, and no duplicate. */
export type DraftCheck = {
  rowNumber: number;
  problems: QuestionProblem[];
  notes: ImportNote[];
  // The bank question it repeats, if any.
  duplicateOf: number | null;
  // Its identity hashes, so the page can find repeats within the drafts too.
  hashes: string[];
};

export type DraftSaveResult = {
  saved: { rowNumber: number; questionId: number }[];
  skipped: { rowNumber: number; reason: 'problems' | 'unknown_name' | 'duplicate' }[];
};

export type NewImport = {
  fileName: string;
  defaultClassId: number;
  defaultSubjectId: number | null;
  defaultExamOriginId: number | null;
  defaultSourceUrl: string | null;
};

/** One spreadsheet row: column title → cell text. */
export type ImportSheetRow = { rowNumber: number; cells: Record<string, string> };

export type ImportSummary = {
  id: number;
  fileName: string;
  createdAt: string;
  createdBy: string;
  defaultPlacement: string | null;
  defaultSource: string | null;
  total: number;
  pending: number;
  approved: number;
  rejected: number;
};

export type ImportRow = {
  id: number;
  rowNumber: number;
  status: ImportRowStatus;
  data: QuestionInput;
  notes: ImportNote[];
  problems: QuestionProblem[];
  duplicateOf: number | null;
  duplicateRow: number | null;
  questionId: number | null;
};

export type ImportDetail = ImportSummary & { rows: ImportRow[] };

export type ApproveResult = { approved: number[]; skipped: { id: number; reason: 'problems' | 'duplicate' | 'not_pending' }[] };

/** Moves many questions to one class, subject and chapter at once. */
export type PlacementChange = { questionIds: number[]; classId: number; subjectId: number | null; chapterId: number | null };

export type QuestionDetail = QuestionInput & {
  id: number;
  className: string;
  subjectName: string | null;
  chapterName: string | null;
  archivedAt: string | null;
  inUse: boolean;
  topics: { id: number; slug: string; name: string }[];
  subjectTopics: { id: number; name: string }[];
  /** The concepts this question is linked to. */
  concepts: { id: number; title: string }[];
  sourceDetails: (QuestionOccurrence & { year: number; organization: string; title: string })[];
  otherSources: { sourceUrl: string; locator: string; examTitle: string | null }[];
};

// Concepts: short lessons placed like questions and linked to the questions that test them.

export type ConceptSummary = {
  id: number;
  title: string;
  classId: number;
  className: string;
  subjectName: string | null;
  chapterName: string | null;
  tags: string[];
  /** Linked questions that are not archived, and how many of them are MCQs (an exam uses those). */
  questionCount: number;
  mcqCount: number;
  /** When the concept, its tags or its questions last changed (ISO). */
  updatedAt: string;
};

export type ConceptPage = { items: ConceptSummary[]; total: number; page: number; pageSize: number };

export type ConceptQuestion = { id: number; type: QuestionType; prompt: string; archived: boolean };

export type ConceptDetail = ConceptSummary & {
  body: string;
  subjectId: number | null;
  chapterId: number | null;
  topicIds: number[];
  /** Only for users with the Questions or Concept menu; others see the counts. */
  questions: ConceptQuestion[] | null;
  /** Whether this user has marked it read. */
  read: boolean;
  /** The series it is in, with its place and neighbours there. */
  series: ConceptSeriesPlace[];
  /** Concepts of the same class sharing its tags (or else its chapter or subject), closest first. */
  related: { id: number; title: string }[];
};

export type ConceptSeriesPlace = {
  id: number;
  title: string;
  position: number;
  count: number;
  prevId: number | null;
  nextId: number | null;
};

export type ConceptSeriesSummary = {
  id: number;
  title: string;
  description: string | null;
  classId: number;
  className: string;
  conceptCount: number;
  /** How many of its concepts this user has read. */
  readCount: number;
  /** MCQs linked to its concepts, for practice. */
  mcqCount: number;
};

export type ConceptSeriesDetail = ConceptSeriesSummary & {
  concepts: { id: number; title: string; position: number; read: boolean; questionCount: number }[];
};

/** A concept laid out for print. questions is null for users who may not see the bank's questions (and answers). */
export type PrintConcept = {
  id: number;
  title: string;
  body: string;
  position: number;
  questions: Omit<PrintQuestion, 'className' | 'subjectName' | 'chapterName'>[] | null;
};

/** What a concept PDF shows: one concept, or a series' concepts in order. */
export type ConceptsPrint = { title: string; className: string; description: string | null; concepts: PrintConcept[] };

export type SeriesPrint = ConceptSeriesSummary & { concepts: PrintConcept[] };

export type ConceptSeriesInput = { title: string; description: string | null; classId: number; conceptIds: number[] };

/** Saving markup drafts may also put the saved concepts, in order, into a new series or at the end of one. */
export type DraftSeries = { title: string } | { id: number };

export type ConceptInput = {
  title: string;
  body: string;
  classId: number;
  subjectId: number | null;
  chapterId: number | null;
  topicIds: number[];
  questionIds: number[];
};

/** A concept written in markup, as named cells like a question draft (class, subject, chapter, tags, title, body). */
export type ConceptDraftRow = { rowNumber: number; cells: Record<string, string> };
export type ConceptDraftCheck = { rowNumber: number; notes: ImportNote[]; problems: string[]; duplicateOf: number | null };
export type ConceptDraftSaveResult = {
  saved: { rowNumber: number; conceptId: number }[];
  skipped: { rowNumber: number; reason: 'problems' | 'unknown_name' | 'duplicate' }[];
  /** The series the saved concepts were added to, when one was asked for. */
  seriesId?: number;
};

/** A picture just added (POST /api/bank/media): its key, for an ![…](img:KEY){size} line. */
export type MediaUpload = { key: string; width: number; height: number };

// English passages (migration 0020, src/shared/passage.ts).

/** A passage as written in markup or the form; blanks are [a] [b] … in body. */
export type PassageInput = {
  kind: PassageKind;
  classId: number;
  subjectId: number;
  /** The paper it came from, as a chapter of the subject ("Model Question 1"). */
  chapterId: number | null;
  topicId: number | null;
  instruction: string;
  body: string;
  box: string | null;
  blanks: PassageBlank[];
  answer: string | null;
  /** Why the answers are right, for the whole passage (each blank may have its own "why" too). */
  explanation: string | null;
  marks: number;
  number: number | null;
};

/** A passage in the bank, with its answers. */
export type PassageDetail = PassageInput & {
  id: number;
  className: string;
  subjectName: string;
  chapterName: string | null;
  topicName: string | null;
  archived: boolean;
  attemptCount: number;
  updatedAt: string;
};

/** A passage in a list: no text or answers. */
export type PassageSummary = {
  id: number;
  kind: PassageKind;
  classId: number;
  className: string;
  subjectId: number;
  subjectName: string;
  chapterId: number | null;
  chapterName: string | null;
  topicId: number | null;
  topicName: string | null;
  instruction: string;
  marks: number;
  blankCount: number;
  number: number | null;
  archived: boolean;
};

export type PassageListPage = { passages: PassageSummary[]; total: number; page: number; pageSize: number };

/** A paper the passages came from: a chapter of their subject. */
/** A page of one's English sittings, newest first. */
export type PassageAttemptPage = { attempts: PassageAttemptSummary[]; total: number; page: number; pageSize: number };

export type PassagePaper = { subjectId: number; chapterId: number; chapterName: string; count: number; marks: number };

/** How many passages a subject topic has to sit. */
export type PassageTopicCount = { subjectId: number; topicId: number; count: number };

/** What saving a passage would do: its problems, or the passage it repeats. */
export type PassageCheck = { problems: string[]; duplicateOf: number | null };
export type PassageSaveResult = { saved: { index: number; id: number }[]; skipped: { index: number; reason: 'problems' | 'duplicate'; duplicateOf?: number }[] };

/** Start a sitting: one passage or several, a whole paper (chapter), or one passage from each topic. minutes null: no time limit. */
export type NewPassageAttempt =
  | { passageIds: number[]; minutes: number | null }
  | { chapterId: number; minutes: number | null }
  // Some topics of a subject, each with how many of its passages to pick at random.
  | { subjectId: number; topics: { topicId: number; count: number }[]; minutes: number | null };

export type PassageAttemptItem = {
  position: number;
  passageId: number;
  kind: PassageKind;
  topicName: string | null;
  instruction: string;
  body: string;
  box: string | null;
  marks: number;
  responses: Record<string, string[]>;
  /** After the sitting ends: the answers, each blank's result, the model answer and the student's own mark. */
  blanks: PassageBlank[] | null;
  judged: Record<string, BlankResult> | null;
  answer: string | null;
  explanation: string | null;
  selfMark: SelfMark | null;
  score: number;
};

export type PassageAttempt = {
  id: number;
  title: string;
  status: 'in_progress' | 'submitted' | 'expired';
  startedAt: string;
  deadlineAt: string | null;
  endedAt: string | null;
  serverNow: string;
  total: number;
  score: number;
  /** Sample answers and written passages the student has still to mark. */
  toJudge: number;
  items: PassageAttemptItem[];
};

export type PassageAttemptSummary = {
  id: number;
  title: string;
  status: PassageAttempt['status'];
  startedAt: string;
  endedAt: string | null;
  total: number;
  score: number;
  passageCount: number;
};

/**
 * A written question's explanation is optional, but the question table (migration 0001) requires one and its CHECK
 * cannot change without rebuilding the table under the bank's links. A written question saved without one stores
 * this marker; the Worker sends it on as no explanation (shownExplanation), so pages and the app never see it.
 */
export const NO_EXPLANATION = '—';
export const shownExplanation = (explanation: string | null | undefined) =>
  explanation && explanation !== NO_EXPLANATION ? explanation : '';
