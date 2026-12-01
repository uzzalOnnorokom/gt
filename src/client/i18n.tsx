import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

const en = {
  appName: 'Govt IT Exam',
  tagline: 'Timed MCQ practice from Bangladesh government IT recruitment papers.',
  signInGoogle: 'Sign in with Google',
  loginFailed: 'Sign-in did not complete. Please try again.',
  navExams: 'My exams',
  navHistory: 'History',
  navTopics: 'By topic',
  signOut: 'Sign out',
  loading: 'Loading…',
  genericError: 'Something went wrong. Please try again.',
  retry: 'Try again',

  newExam: 'New exam',
  noExams: 'No exams yet. Create your first one — by default it picks random MCQs from the whole bank.',
  questionsN: '{n} questions',
  minutesN: '{n} min',
  negativeN: '−{n} per wrong',
  noNegative: 'No negative marking',
  attemptsN: 'Taken {n} times',
  attemptsOfN: 'Taken {n} of {max}',
  start: 'Start',
  resume: 'Resume',
  archive: 'Delete',
  archiveConfirm: 'Delete “{title}”? Its past results stay in your history.',
  allQuestions: 'All MCQs',
  modeFixed: 'Same questions every time',
  modePerAttempt: 'New questions every attempt',
  attemptLimit: 'You have used all attempts for this exam.',

  examTitle: 'Exam title',
  defaultTitle: 'Random practice',
  timeAndCount: 'Questions and time',
  custom: 'Custom',
  questionCount: 'Number of MCQs',
  durationMinutes: 'Time (minutes)',
  marking: 'Marking',
  markingHint: '1 mark per correct answer.',
  negNone: 'No negative',
  questionSet: 'Question set',
  maxAttempts: 'Attempt limit',
  unlimited: 'Unlimited',
  filters: 'Choose questions',
  filtersHint: 'Leave both empty for random questions from every MCQ. Within a list any match counts; picking both topics and sources needs a match in each.',
  topics: 'Topics',
  sources: 'Source exams',
  searchTopics: 'Search topics',
  searchSources: 'Search exams',
  selectedN: '{n} selected',
  clearSelection: 'Clear',
  availableN: '{n} MCQs match',
  notEnough: 'Only {n} MCQs match. Lower the count or widen the filters.',
  create: 'Create exam',
  creating: 'Creating…',
  cancel: 'Cancel',

  timeLeft: 'Time left',
  answeredOf: '{a}/{n} answered',
  questionN: 'Question {n}',
  markReview: 'Review later',
  clearAnswer: 'Clear answer',
  prev: 'Previous',
  next: 'Next',
  submit: 'Submit',
  submitting: 'Submitting…',
  submitConfirm: 'Submit now? {n} questions are unanswered.',
  submitConfirmAll: 'Submit your answers now?',
  saving: 'Saving…',
  saved: 'Saved',
  saveFailed: 'Not saved yet — retrying',
  keyboardHint: 'Keys: 1–4 to answer, ← → to move',
  viewSingle: 'One at a time',
  viewList: 'All on one page',
  autoAdvance: 'Go to the next question after answering',

  score: 'Score',
  correct: 'Correct',
  wrong: 'Wrong',
  skipped: 'Skipped',
  timeTaken: 'Time taken',
  yourAnswer: 'Your answer',
  correctAnswer: 'Correct answer',
  notAnswered: 'Not answered',
  explanation: 'Explanation',
  showAll: 'All',
  showWrong: 'Wrong',
  showSkipped: 'Skipped',
  retake: 'Take again',
  backToExams: 'Back to my exams',
  nothingHere: 'Nothing to show here.',

  noHistory: 'Your finished and running attempts will appear here.',
  status_in_progress: 'In progress',
  status_submitted: 'Submitted',
  status_expired: 'Time ran out',
  open: 'Open',

  noStats: 'Finish an exam to see how you do in each topic.',
  accuracy: 'Accuracy',
  correctOfAnswered: '{c} correct of {a} answered · {n} seen',
  topicsHint: 'Weakest topics first. Topics come from the questions you have seen.',
};

type Dictionary = typeof en;
export type TextKey = keyof Dictionary;

const bn: Dictionary = {
  appName: 'সরকারি IT পরীক্ষা',
  tagline: 'বাংলাদেশ সরকারি IT নিয়োগ পরীক্ষার প্রশ্ন দিয়ে সময় ধরে MCQ অনুশীলন।',
  signInGoogle: 'Google দিয়ে sign in',
  loginFailed: 'Sign in সম্পন্ন হয়নি। আবার চেষ্টা করো।',
  navExams: 'আমার পরীক্ষা',
  navHistory: 'ইতিহাস',
  navTopics: 'Topic অনুযায়ী',
  signOut: 'Sign out',
  loading: 'লোড হচ্ছে…',
  genericError: 'কোনো সমস্যা হয়েছে। আবার চেষ্টা করো।',
  retry: 'আবার চেষ্টা',

  newExam: 'নতুন পরীক্ষা',
  noExams: 'এখনো কোনো পরীক্ষা নেই। প্রথমটা বানাও — কিছু না বাছলে পুরো ব্যাংক থেকে random MCQ আসবে।',
  questionsN: '{n}টি প্রশ্ন',
  minutesN: '{n} মিনিট',
  negativeN: 'প্রতি ভুলে −{n}',
  noNegative: 'নেগেটিভ মার্কিং নেই',
  attemptsN: '{n} বার দেওয়া হয়েছে',
  attemptsOfN: '{max} বারের মধ্যে {n} বার',
  start: 'শুরু করো',
  resume: 'চালিয়ে যাও',
  archive: 'মুছে ফেলো',
  archiveConfirm: '“{title}” মুছে ফেলবে? আগের ফলাফল ইতিহাসে থেকে যাবে।',
  allQuestions: 'সব MCQ',
  modeFixed: 'প্রতিবার একই প্রশ্ন',
  modePerAttempt: 'প্রতিবার নতুন প্রশ্ন',
  attemptLimit: 'এই পরীক্ষা যতবার দেওয়া যায়, সব শেষ।',

  examTitle: 'পরীক্ষার নাম',
  defaultTitle: 'Random অনুশীলন',
  timeAndCount: 'প্রশ্নসংখ্যা ও সময়',
  custom: 'নিজে ঠিক করো',
  questionCount: 'MCQ সংখ্যা',
  durationMinutes: 'সময় (মিনিট)',
  marking: 'মার্কিং',
  markingHint: 'প্রতি সঠিক উত্তরে ১ নম্বর।',
  negNone: 'নেগেটিভ নেই',
  questionSet: 'প্রশ্নসেট',
  maxAttempts: 'সর্বোচ্চ কতবার',
  unlimited: 'সীমা নেই',
  filters: 'প্রশ্ন বাছাই',
  filtersHint: 'দুটোই খালি রাখলে সব MCQ থেকে random প্রশ্ন আসবে। একই তালিকায় যেকোনো একটা মিললেই চলবে; topic আর source দুটোই বাছলে দুটোই মিলতে হবে।',
  topics: 'Topic',
  sources: 'প্রশ্নের উৎস (পরীক্ষা)',
  searchTopics: 'Topic খোঁজো',
  searchSources: 'পরীক্ষা খোঁজো',
  selectedN: '{n}টি বাছা হয়েছে',
  clearSelection: 'মুছো',
  availableN: 'এই বাছাইয়ে {n}টি MCQ আছে',
  notEnough: 'মাত্র {n}টি MCQ মিলছে। সংখ্যা কমাও বা বাছাই বাড়াও।',
  create: 'পরীক্ষা বানাও',
  creating: 'বানানো হচ্ছে…',
  cancel: 'বাতিল',

  timeLeft: 'বাকি সময়',
  answeredOf: '{n}টির মধ্যে {a}টির উত্তর',
  questionN: 'প্রশ্ন {n}',
  markReview: 'পরে দেখবো',
  clearAnswer: 'উত্তর মুছো',
  prev: 'আগের',
  next: 'পরের',
  submit: 'জমা দাও',
  submitting: 'জমা হচ্ছে…',
  submitConfirm: 'এখনই জমা দেবে? {n}টি প্রশ্নের উত্তর দেওয়া হয়নি।',
  submitConfirmAll: 'এখনই উত্তর জমা দেবে?',
  saving: 'সেভ হচ্ছে…',
  saved: 'সেভ হয়েছে',
  saveFailed: 'এখনো সেভ হয়নি — আবার চেষ্টা হচ্ছে',
  keyboardHint: 'কী-বোর্ড: ১–৪ চেপে উত্তর, ← → দিয়ে আগে-পরে',
  viewSingle: 'একটা একটা করে',
  viewList: 'সব একসাথে',
  autoAdvance: 'উত্তর দিলেই পরের প্রশ্নে যাও',

  score: 'স্কোর',
  correct: 'সঠিক',
  wrong: 'ভুল',
  skipped: 'বাদ',
  timeTaken: 'সময় লেগেছে',
  yourAnswer: 'তোমার উত্তর',
  correctAnswer: 'সঠিক উত্তর',
  notAnswered: 'উত্তর দাওনি',
  explanation: 'ব্যাখ্যা',
  showAll: 'সব',
  showWrong: 'ভুলগুলো',
  showSkipped: 'বাদগুলো',
  retake: 'আবার দাও',
  backToExams: 'আমার পরীক্ষায় ফেরো',
  nothingHere: 'এখানে দেখানোর কিছু নেই।',

  noHistory: 'তোমার শেষ করা আর চলমান পরীক্ষাগুলো এখানে দেখাবে।',
  status_in_progress: 'চলছে',
  status_submitted: 'জমা দেওয়া',
  status_expired: 'সময় শেষ',
  open: 'খোলো',

  noStats: 'একটা পরীক্ষা শেষ করলে এখানে topic অনুযায়ী ফল দেখাবে।',
  accuracy: 'নির্ভুলতা',
  correctOfAnswered: '{a}টি উত্তরের মধ্যে {c}টি সঠিক · {n}টি দেখা',
  topicsHint: 'সবচেয়ে দুর্বল topic আগে। যেসব প্রশ্ন দেখেছো সেগুলোর topic থেকে হিসাব।',
};

export type Lang = 'bn' | 'en';
const dictionaries: Record<Lang, Dictionary> = { bn, en };
const STORAGE_KEY = 'lang';

function storedLang(): Lang {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'bn' || value === 'en') return value;
  } catch {
    // Storage can be unavailable; fall back to Bangla.
  }
  return 'bn';
}

type I18n = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TextKey, vars?: Record<string, string | number>) => string;
  num: (value: number) => string;
  date: (iso: string) => string;
};

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(storedLang);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies for this visit.
    }
  }, []);

  const value = useMemo<I18n>(() => {
    const locale = lang === 'bn' ? 'bn-BD' : 'en-GB';
    const numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    const num = (n: number) => numberFormat.format(n);
    return {
      lang,
      setLang,
      num,
      date: (iso) => dateFormat.format(new Date(iso)),
      t: (key, vars) =>
        dictionaries[lang][key].replace(/\{(\w+)\}/g, (_, name: string) => {
          const v = vars?.[name];
          return typeof v === 'number' ? num(v) : String(v ?? '');
        }),
    };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}
