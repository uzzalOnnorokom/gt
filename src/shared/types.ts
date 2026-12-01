// Shapes shared by the Worker API and the React client.

export type User = { id: number; displayName: string; email: string | null };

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
