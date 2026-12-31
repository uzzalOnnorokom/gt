import type {
  NewPassageAttempt,
  PassageAttempt,
  PassageAttemptPage,
  PassageCheck,
  PassageDetail,
  PassageInput,
  PassageListPage,
  PassageSaveResult,
  PassagePaper,
  PassageTopicCount,
  MediaUpload,
  ConceptSeriesDetail,
  ConceptsPrint,
  ConceptSeriesInput,
  ConceptSeriesSummary,
  DraftSeries,
  RevealedAnswer,
  AllowedEmail,
  ApproveResult,
  BankMenu,
  ConceptDetail,
  ConceptDraftCheck,
  ConceptDraftRow,
  ConceptDraftSaveResult,
  ConceptInput,
  ConceptPage,
  ImportDetail,
  ImportSheetRow,
  ImportSummary,
  NewImport,
  AnswerChange,
  Attempt,
  AttemptResult,
  BankSource,
  BankTopic,
  Catalog,
  ClassNode,
  DraftCheck,
  DraftRow,
  DraftSaveResult,
  ExamSummary,
  HistoryPage,
  PlacementChange,
  NewExam,
  OfflineLogin,
  PrintQuestionPage,
  QuestionDetail,
  QuestionInput,
  QuestionPage,
  Report,
  ReportQuestionPage,
  SeriesPrint,
  SourceInput,
  ResultUpload,
  SyncPage,
  SyncStatus,
  UploadedPage,
  UploadResult,
  TopicInput,
  TopicPerformance,
  User,
} from '../shared/types';
import { cachedUser, isLocalPath, localFetch, localMode, offlineSession, rememberUser, wipeLocal } from './local';
import { isNative, nativeSignOut, serverFetch } from './native';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public body: Record<string, unknown>) {
    super(code);
  }
}

// Called with 'unauthorized', or 'not_allowed' when the user's email was taken off the allowed list.
/** The API path segment for each level of the class → subject → chapter tree. */
/** A node of the class tree, named as its API path. Subject topics live at /subject-topics, apart from tags at /topics. */
export type PlacementLevel = 'classes' | 'subjects' | 'chapters' | 'subject-topics';

let onUnauthorized: (code: string) => void = () => {};
export const setUnauthorizedHandler = (handler: (code: string) => void) => {
  onUnauthorized = handler;
};

// Called after an attempt is submitted; the app uses it to send the result to the site.
let onSubmitted: () => void = () => {};
export const setSubmittedHandler = (handler: () => void) => {
  onSubmitted = handler;
};

// Edits to questions and concepts go to the server, and the device's copy changes only on a later sync.
// So in local mode the bank's question pages, and the concept pages for someone who can edit the bank,
// read from the server, and from the device offline. Students keep reading concepts from the device.
const bankEditor = () => {
  const user = cachedUser();
  return !!user && (user.isAdmin || (user.menus?.length ?? 0) > 0);
};
// The bank's pages, for someone who edits it, also read the class tree, tags and source exams from the server: the
// device's copy lacks what was made since the last sync (a new subject, chapter or topic).
const onBankPage = () => location.hash.startsWith('#/bank');
const serverFirst = (method: string, path: string) =>
  localMode && method === 'GET'
  && (/^\/api\/bank\/questions(\/|\?|$)/.test(path) || (/^\/api\/concepts(\/|\?|$)/.test(path) && bankEditor())
    || (/^\/api\/bank\/(classes|topics|sources)(\?|$)/.test(path) && bankEditor() && onBankPage()));

async function request<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  const fromServer = () => serverFetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    keepalive,
  });
  const response = serverFirst(method, path)
    ? await fromServer().catch(() => localFetch(method, path, body))
    : isLocalPath(method, path) ? await localFetch(method, path, body) : await fromServer();
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data.error ?? 'server_error';
    // The site has taken this user off the allowed list: the device keeps none of their data.
    // Other 401s (an expired sign-in) only sign out and keep the data for the next sign-in.
    if (response.status === 401 && code === 'not_allowed' && localMode) await wipeLocal().catch(() => {});
    if (response.status === 401) onUnauthorized(code);
    throw new ApiError(response.status, code, data);
  }
  return data as T;
}

// In local mode the app also opens offline, as the user the server last confirmed.
// Only the server saying the session is gone (401) forgets them.
async function me() {
  if (!localMode) return request<User>('GET', '/api/me');
  // Opened with an offline code: the site has no session for this user.
  const offlineUser = offlineSession() ? cachedUser() : null;
  if (offlineUser) {
    // The device's own server learns who this is again, as it does after each online check.
    await rememberUser(offlineUser);
    return offlineUser;
  }
  let user: User | null;
  try {
    user = await request<User>('GET', '/api/me');
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await rememberUser(null);
      throw error;
    }
    user = cachedUser();
    if (!user) throw error;
  }
  await rememberUser(user);
  return user;
}

export const api = {
  me,
  logout: () => (isNative ? nativeSignOut() : request<void>('POST', '/auth/logout'))
    .finally(() => localMode && rememberUser(null)),
  catalog: (classId: number) => request<Catalog>('GET', `/api/catalog?class=${classId}`),
  candidateCount: (filters: Pick<NewExam, 'questionType' | 'classId' | 'subjectIds' | 'chapterIds' | 'topicIds' | 'sourceIds'>) =>
    request<{ count: number }>('POST', '/api/candidates/count', filters),
  exams: () => request<ExamSummary[]>('GET', '/api/exams'),
  createExam: (exam: NewExam) => request<{ id: number }>('POST', '/api/exams', exam),
  archiveExam: (id: number) => request<void>('DELETE', `/api/exams/${id}`),
  startAttempt: (examId: number) => request<{ attemptId: number }>('POST', `/api/exams/${examId}/attempts`),
  // Reading is open to everyone; changing needs the Concept menu.
  concepts: {
    list: (query: URLSearchParams) => request<ConceptPage>('GET', `/api/concepts?${query}`),
    get: (id: number) => request<ConceptDetail>('GET', `/api/concepts/${id}`),
    create: (input: ConceptInput) => request<{ id: number }>('POST', '/api/bank/concepts', input),
    update: (id: number, input: ConceptInput) => request<void>('PUT', `/api/bank/concepts/${id}`, input),
    remove: (id: number) => request<void>('DELETE', `/api/bank/concepts/${id}`),
    setQuestions: (id: number, questionIds: number[]) =>
      request<void>('PUT', `/api/bank/concepts/${id}/questions`, { questionIds }),
    checkDrafts: (rows: ConceptDraftRow[]) => request<ConceptDraftCheck[]>('POST', '/api/bank/concepts/drafts/check', { rows }),
    saveDrafts: (rows: ConceptDraftRow[], series?: DraftSeries) =>
      request<ConceptDraftSaveResult>('POST', '/api/bank/concepts/drafts/save', { rows, series }),
    series: (classId: number | null) => request<ConceptSeriesSummary[]>('GET', `/api/concepts/series${classId ? `?class=${classId}` : ''}`),
    seriesGet: (id: number) => request<ConceptSeriesDetail>('GET', `/api/concepts/series/${id}`),
    seriesPrint: (id: number) => request<SeriesPrint>('GET', `/api/concepts/series/${id}/print`),
    conceptPrint: (id: number) => request<ConceptsPrint>('GET', `/api/concepts/${id}/print`),
    markRead: (id: number, read: boolean) => request<void>('POST', `/api/concepts/${id}/read`, { read }),
    createSeries: (input: ConceptSeriesInput) => request<{ id: number }>('POST', '/api/bank/concepts/series', input),
    updateSeries: (id: number, input: ConceptSeriesInput) => request<void>('PUT', `/api/bank/concepts/series/${id}`, input),
    removeSeries: (id: number) => request<void>('DELETE', `/api/bank/concepts/series/${id}`),
  },
  attempt: (id: number) => request<Attempt>('GET', `/api/attempts/${id}`),
  passages: {
    list: (query: URLSearchParams) => request<PassageListPage>('GET', `/api/passages?${query}`),
    papers: () => request<PassagePaper[]>('GET', '/api/passages/papers'),
    // The class tree with only the subjects that have passages, from the site (all subjects with all=true).
    classes: (all = false) => request<ClassNode[]>('GET', `/api/passages/classes${all ? '?all=1' : ''}`),
    topics: () => request<PassageTopicCount[]>('GET', '/api/passages/topics'),
    attempts: (page = 1) => request<PassageAttemptPage>('GET', `/api/passages/attempts?page=${page}`),
    start: (input: NewPassageAttempt) => request<{ id: number }>('POST', '/api/passages/attempts', input),
    attempt: (id: number) => request<PassageAttempt>('GET', `/api/passages/attempts/${id}`),
    save: (id: number, items: { position: number; responses: Record<string, string[]> }[], keepalive = false) =>
      request<void>('PUT', `/api/passages/attempts/${id}/responses`, { items }, keepalive),
    submit: (id: number, items: { position: number; responses: Record<string, string[]> }[]) =>
      request<PassageAttempt>('POST', `/api/passages/attempts/${id}/submit`, { items }),
    judge: (id: number, position: number, body: { label: string; result: 'right' | 'wrong' | 'self' } | { selfMark: string }) =>
      request<PassageAttempt>('PUT', `/api/passages/attempts/${id}/items/${position}/judge`, body),
    removeAttempt: (id: number) => request<void>('DELETE', `/api/passages/attempts/${id}`),
    // The Passages bank menu.
    bankList: (query: URLSearchParams) => request<PassageListPage>('GET', `/api/bank/passages?${query}`),
    get: (id: number) => request<PassageDetail>('GET', `/api/bank/passages/${id}`),
    check: (passages: PassageInput[]) => request<PassageCheck[]>('POST', '/api/bank/passages/check', { passages }),
    saveAll: (passages: PassageInput[]) => request<PassageSaveResult>('POST', '/api/bank/passages/save', { passages }),
    update: (id: number, passage: PassageInput) => request<void>('PUT', `/api/bank/passages/${id}`, passage),
    remove: (id: number) => request<{ archived: boolean }>('DELETE', `/api/bank/passages/${id}`),
    restore: (id: number) => request<void>('POST', `/api/bank/passages/${id}/restore`),
  },
  revealAnswer: (id: number, position: number) =>
    request<RevealedAnswer>('POST', `/api/attempts/${id}/questions/${position}/reveal`),
  saveAnswers: (id: number, answers: AnswerChange[], keepalive = false) =>
    request<void>('PUT', `/api/attempts/${id}/answers`, { answers }, keepalive),
  submit: (id: number, answers: AnswerChange[]) =>
    request<AttemptResult>('POST', `/api/attempts/${id}/submit`, { answers }).then((result) => {
      onSubmitted();
      return result;
    }),
  history: (query: URLSearchParams) => request<HistoryPage>('GET', `/api/attempts?${query}`),
  topicStats: () => request<TopicPerformance[]>('GET', '/api/stats/topics'),
  report: (query: URLSearchParams) => request<Report>('GET', `/api/report?${query}`),
  reportQuestions: (query: URLSearchParams) => request<ReportQuestionPage>('GET', `/api/report/questions?${query}`),

  bank: {
    // Questions written in markup or the form: what saving would do, and saving (50 and 25 rows at most).
    checkDrafts: (rows: DraftRow[]) => request<DraftCheck[]>('POST', '/api/bank/drafts/check', { rows }),
    // A picture for a question or concept text; sent as the image itself, so not through request().
    uploadMedia: async (blob: Blob, width: number, height: number) => {
      const response = await serverFetch(`/api/bank/media?w=${width}&h=${height}`,
        { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new ApiError(response.status, data.error ?? 'server_error', data);
      return data as MediaUpload;
    },
    // Taking a picture out of a text: the site deletes it unless a saved text still shows it (409, kept).
    deleteMedia: (key: string) => request<void>('DELETE', `/api/bank/media/${key}`),
    saveDrafts: (rows: DraftRow[]) => request<DraftSaveResult>('POST', '/api/bank/drafts/save', { rows }),
    classes: () => request<ClassNode[]>('GET', '/api/bank/classes'),
    createClass: (name: string) => request<{ id: number }>('POST', '/api/bank/classes', { name }),
    createSubject: (classId: number, name: string) => request<{ id: number }>('POST', '/api/bank/subjects', { classId, name }),
    createChapter: (subjectId: number, name: string) =>
      request<{ id: number }>('POST', '/api/bank/chapters', { subjectId, name }),
    createSubjectTopic: (subjectId: number, name: string) =>
      request<{ id: number }>('POST', '/api/bank/subject-topics', { subjectId, name }),
    renameNode: (kind: PlacementLevel, id: number, name: string) =>
      request<void>('PUT', `/api/bank/${kind}/${id}`, { name }),
    deleteNode: (kind: PlacementLevel, id: number) => request<void>('DELETE', `/api/bank/${kind}/${id}`),
    moveQuestions: (change: PlacementChange) =>
      request<{ moved: number }>('POST', '/api/bank/questions/placement', change),

    topics: () => request<BankTopic[]>('GET', '/api/bank/topics'),
    createTopic: (topic: TopicInput) => request<{ id: number }>('POST', '/api/bank/topics', topic),
    updateTopic: (id: number, topic: TopicInput) => request<void>('PUT', `/api/bank/topics/${id}`, topic),
    deleteTopic: (id: number) => request<void>('DELETE', `/api/bank/topics/${id}`),

    sources: () => request<BankSource[]>('GET', '/api/bank/sources'),
    createSource: (source: SourceInput) => request<{ id: number }>('POST', '/api/bank/sources', source),
    updateSource: (id: number, source: SourceInput) => request<void>('PUT', `/api/bank/sources/${id}`, source),
    deleteSource: (id: number) => request<void>('DELETE', `/api/bank/sources/${id}`),

    questions: (query: URLSearchParams) => request<QuestionPage>('GET', `/api/bank/questions?${query}`),
    printQuestions: (query: URLSearchParams) => request<PrintQuestionPage>('GET', `/api/bank/questions/print?${query}`),
    question: (id: number) => request<QuestionDetail>('GET', `/api/bank/questions/${id}`),
    createQuestion: (question: QuestionInput) => request<{ id: number }>('POST', '/api/bank/questions', question),
    updateQuestion: (id: number, question: QuestionInput) =>
      request<void>('PUT', `/api/bank/questions/${id}`, question),
    setQuestionTopics: (id: number, topicIds: number[]) =>
      request<void>('PUT', `/api/bank/questions/${id}/topics`, { topicIds }),
    linkQuestionSource: (id: number, sourceId: number, link: { sourceUrl: string; locator: string }) =>
      request<void>('PUT', `/api/bank/questions/${id}/sources/${sourceId}`, link),
    unlinkQuestionSource: (id: number, sourceId: number) =>
      request<void>('DELETE', `/api/bank/questions/${id}/sources/${sourceId}`),
    setQuestionConcepts: (id: number, conceptIds: number[]) =>
      request<void>('PUT', `/api/bank/questions/${id}/concepts`, { conceptIds }),
    archiveQuestion: (id: number) => request<void>('DELETE', `/api/bank/questions/${id}`),
    restoreQuestion: (id: number) => request<void>('POST', `/api/bank/questions/${id}/restore`),
  },

  admin: {
    allowedEmails: () => request<AllowedEmail[]>('GET', '/api/admin/allowed-emails'),
    addAllowedEmails: (emails: string[]) =>
      request<{ added: number; invalid: string[] }>('POST', '/api/admin/allowed-emails', { emails }),
    removeAllowedEmail: (email: string) =>
      request<void>('DELETE', `/api/admin/allowed-emails/${encodeURIComponent(email)}`),
    setEmailClasses: (email: string, classIds: number[]) =>
      request<void>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/classes`, { classIds }),
    setSyncHold: (email: string, held: boolean) =>
      request<void>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/sync-hold`, { held }),
    setEmailMenus: (email: string, menus: BankMenu[]) =>
      request<void>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/menus`, { menus }),
    setEmailAdmin: (email: string, admin: boolean) =>
      request<void>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/admin`, { admin }),
    // action 'new' makes a new code and returns it; 'clear' removes the code.
    setOfflineCode: (email: string, action: 'new' | 'clear') =>
      request<{ code: string | null }>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/offline-code`, { action }),
    setEmailUpload: (email: string, upload: AllowedEmail['upload']) =>
      request<void>('PUT', `/api/admin/allowed-emails/${encodeURIComponent(email)}/upload`, upload),
    // Results one user's app sent to the site; query has email, and optionally from, to (ISO) and page.
    uploads: (query: URLSearchParams) => request<UploadedPage>('GET', `/api/admin/uploads?${query}`),
    deleteUploads: (attemptIds: number[]) =>
      request<{ attempts: number; exams: number }>('POST', '/api/admin/uploads/delete', { attemptIds }),
    // Hard deletes: nothing of the attempt, or of the exam and all its attempts, is kept.
    deleteAttempt: (id: number) => request<void>('DELETE', `/api/admin/attempts/${id}`),
    deleteExam: (id: number) => request<{ attempts: number }>('DELETE', `/api/admin/exams/${id}`),
  },

  sync: {
    changes: (after: number) => request<SyncPage>('GET', `/api/sync/changes?after=${after}&limit=500`),
    // until (ISO): also count, or publish only, the changes made by then.
    status: (until?: string) =>
      request<SyncStatus>('GET', `/api/sync/status${until ? `?until=${encodeURIComponent(until)}` : ''}`),
    publish: (until?: string) => request<SyncStatus>('POST', '/api/sync/publish', until ? { until } : {}),
    offlineLogins: () => request<OfflineLogin[]>('GET', '/api/sync/offline-logins'),
  },

  results: {
    // A 409 means the site will never take this attempt; the app records that and stops sending it.
    upload: (upload: ResultUpload) =>
      request<UploadResult>('POST', '/api/results/upload', upload).catch((error) => {
        if (error instanceof ApiError && error.status === 409 && typeof error.body.rejected === 'string') {
          return { rejected: error.body.rejected };
        }
        throw error;
      }),
  },

  imports: {
    list: () => request<ImportSummary[]>('GET', '/api/bank/imports'),
    create: (input: NewImport) => request<{ id: number }>('POST', '/api/bank/imports', input),
    addRows: (id: number, rows: ImportSheetRow[]) => request<void>('POST', `/api/bank/imports/${id}/rows`, { rows }),
    get: (id: number) => request<ImportDetail>('GET', `/api/bank/imports/${id}`),
    updateRow: (id: number, rowId: number, data: QuestionInput) =>
      request<void>('PUT', `/api/bank/imports/${id}/rows/${rowId}`, { data }),
    approve: (id: number, rowIds: number[]) => request<ApproveResult>('POST', `/api/bank/imports/${id}/approve`, { rowIds }),
    reject: (id: number, rowIds: number[]) => request<void>('POST', `/api/bank/imports/${id}/reject`, { rowIds }),
    reopen: (id: number, rowIds: number[]) => request<void>('POST', `/api/bank/imports/${id}/reopen`, { rowIds }),
    remove: (id: number) => request<void>('DELETE', `/api/bank/imports/${id}`),
  },
};
