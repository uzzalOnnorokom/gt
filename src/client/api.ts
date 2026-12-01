import type {
  AnswerChange,
  Attempt,
  AttemptResult,
  Catalog,
  ExamSummary,
  NewExam,
  TopicPerformance,
  User,
} from '../shared/types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public body: Record<string, unknown>) {
    super(code);
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (handler: () => void) => {
  onUnauthorized = handler;
};

async function request<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    keepalive,
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    throw new ApiError(response.status, data.error ?? 'server_error', data);
  }
  return data as T;
}

export const api = {
  me: () => request<User>('GET', '/api/me'),
  logout: () => request<void>('POST', '/auth/logout'),
  catalog: () => request<Catalog>('GET', '/api/catalog'),
  candidateCount: (topicIds: number[], sourceIds: number[]) =>
    request<{ count: number }>('POST', '/api/candidates/count', { topicIds, sourceIds }),
  exams: () => request<ExamSummary[]>('GET', '/api/exams'),
  createExam: (exam: NewExam) => request<{ id: number }>('POST', '/api/exams', exam),
  archiveExam: (id: number) => request<void>('DELETE', `/api/exams/${id}`),
  startAttempt: (examId: number) => request<{ attemptId: number }>('POST', `/api/exams/${examId}/attempts`),
  attempt: (id: number) => request<Attempt>('GET', `/api/attempts/${id}`),
  saveAnswers: (id: number, answers: AnswerChange[], keepalive = false) =>
    request<void>('PUT', `/api/attempts/${id}/answers`, { answers }, keepalive),
  submit: (id: number, answers: AnswerChange[]) =>
    request<AttemptResult>('POST', `/api/attempts/${id}/submit`, { answers }),
  history: () => request<AttemptResult[]>('GET', '/api/attempts'),
  topicStats: () => request<TopicPerformance[]>('GET', '/api/stats/topics'),
};
