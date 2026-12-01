// Shapes shared by the Worker API and the React client.

export type User = { id: number; displayName: string; email: string | null; isAdmin: boolean };

/** An email that may sign in. Admins come from ADMIN_EMAILS and have no addedAt. */
export type AllowedEmail = {
  email: string;
  isAdmin: boolean;
  addedAt: string | null;
  addedBy: string | null;
  // The name of the account that signed in with this email, once someone has.
  userName: string | null;
};

export type Topic = { id: number; slug: string; name: string; mcqCount: number };

export type Source = {
  id: number;
  year: number;
  organization: string;
  title: string;
  mcqCount: number;
};

export type Preset = { slug: string; name: string; questionCount: number; durationSeconds: number; isDefault: boolean };

export type Catalog = { topics: Topic[]; sources: Source[]; presets: Preset[] };

export type QuestionSetMode = 'fixed' | 'per_attempt';

export type NewExam = {
  title: string;
  questionCount: number;
  durationMinutes: number;
  negativeMarks: number;
  questionSetMode: QuestionSetMode;
  maxAttempts: number | null;
  topicIds: number[];
  sourceIds: number[];
};

export type ExamSummary = {
  id: number;
  title: string;
  questionCount: number;
  durationSeconds: number;
  negativeMarks: number;
  questionSetMode: QuestionSetMode;
  maxAttempts: number | null;
  createdAt: string;
  attemptCount: number;
  activeAttemptId: number | null;
  topics: string[];
  sources: string[];
};

export type AttemptStatus = 'in_progress' | 'submitted' | 'expired';

export type AttemptResult = {
  attemptId: number;
  examId: number;
  examTitle: string;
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
};

export type AttemptQuestion = {
  position: number;
  prompt: string;
  options: string[];
  selectedOption: string | null;
  markedForReview: boolean;
  // Present only after the attempt has ended.
  answer?: string;
  explanation?: string;
};

export type Attempt = {
  id: number;
  examId: number;
  examTitle: string;
  status: AttemptStatus;
  startedAt: string;
  deadlineAt: string;
  serverNow: string;
  marksPerCorrect: number;
  negativeMarks: number;
  questions: AttemptQuestion[];
  result: AttemptResult | null;
};

export type AnswerChange = { position: number; selectedOption: string | null; markedForReview: boolean };

export type TopicPerformance = {
  slug: string;
  name: string;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
  accuracyPercent: number | null;
};

export type ApiError = { error: string };

// Question bank

export type BankTopic = {
  id: number;
  slug: string;
  name: string;
  questionCount: number;
  mcqCount: number;
  examCount: number;
};

export type TopicInput = { slug: string; name: string };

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
  topics: string[];
  sourceCount: number;
  archived: boolean;
};

export type QuestionPage = { items: QuestionListItem[]; total: number; page: number; pageSize: number };

export type QuestionOccurrence = { examOriginId: number; sourceUrl: string; locator: string };

export type QuestionInput = {
  type: QuestionType;
  prompt: string;
  options: string[] | null;
  answer: string;
  explanation: string;
  answerOrigin: AnswerOrigin;
  answerSourceUrl: string | null;
  topicIds: number[];
  sources: QuestionOccurrence[];
};

/** Why a question draft cannot be saved yet. */
export type QuestionProblem =
  | 'type' | 'prompt' | 'explanation' | 'answer' | 'options' | 'options_duplicate' | 'answer_not_option'
  | 'answer_origin' | 'answer_source_url' | 'answer_source_missing' | 'topics' | 'sources';

// Excel import: rows wait for review and become questions only when approved.

export type ImportRowStatus = 'pending' | 'approved' | 'rejected';

/** A spreadsheet value the import could not match; the row can still be approved. */
export type ImportNote = { code: 'unknown_topic' | 'unknown_source' | 'unknown_type'; value: string };

export type NewImport = { fileName: string; defaultExamOriginId: number | null; defaultSourceUrl: string | null };

/** One spreadsheet row: column title → cell text. */
export type ImportSheetRow = { rowNumber: number; cells: Record<string, string> };

export type ImportSummary = {
  id: number;
  fileName: string;
  createdAt: string;
  createdBy: string;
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

export type QuestionDetail = QuestionInput & {
  id: number;
  archivedAt: string | null;
  inUse: boolean;
  topics: { id: number; slug: string; name: string }[];
  sourceDetails: (QuestionOccurrence & { year: number; organization: string; title: string })[];
  otherSources: { sourceUrl: string; locator: string; examTitle: string | null }[];
};
