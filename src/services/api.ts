import type {
  BallOutcomeKey,
  MatchBallsResponse,
  MatchesListResponse,
  SimulateResponse,
} from '../shared/matchTypes.ts';

export interface HealthResponse {
  status: string;
}

export type UserRole = 'FAN' | 'ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface AdminStatusResponse {
  authorized: boolean;
  role: UserRole;
  userId: string;
  email?: string;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly details?: ValidationIssue[];
  public readonly code?: string;
  public readonly retryAfterSeconds?: number;
  public readonly category?: string;

  constructor(
    status: number,
    message: string,
    options?: {
      details?: ValidationIssue[];
      code?: string;
      retryAfterSeconds?: number;
      category?: string;
    },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.details = options?.details;
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.category = options?.category;
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const payload: unknown = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const obj =
      typeof payload === 'object' && payload !== null
        ? (payload as {
            error?: unknown;
            details?: unknown;
            code?: unknown;
            retryAfterSeconds?: unknown;
            category?: unknown;
          })
        : {};

    const message =
      typeof obj.error === 'string'
        ? obj.error
        : `Request failed with status ${response.status}`;

    const details = Array.isArray(obj.details)
      ? obj.details.filter(
          (item): item is ValidationIssue =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as ValidationIssue).path === 'string' &&
            typeof (item as ValidationIssue).message === 'string',
        )
      : undefined;

    const code = typeof obj.code === 'string' ? obj.code : undefined;
    const retryAfterSeconds =
      typeof obj.retryAfterSeconds === 'number' && Number.isFinite(obj.retryAfterSeconds)
        ? obj.retryAfterSeconds
        : undefined;
    const category = typeof obj.category === 'string' ? obj.category : undefined;

    throw new ApiClientError(response.status, message, {
      details,
      code,
      retryAfterSeconds,
      category,
    });
  }

  return payload as T;
}

export function checkHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/api/health');
}

export function signupApi(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function loginApi(input: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function fetchMeApi(token: string): Promise<{ user: AuthUser }> {
  return apiRequest<{ user: AuthUser }>('/api/auth/me', { method: 'GET' }, token);
}

export function fetchAdminStatusApi(token: string): Promise<AdminStatusResponse> {
  return apiRequest<AdminStatusResponse>('/api/admin/status', { method: 'GET' }, token);
}

export function fetchMatchesApi(): Promise<MatchesListResponse> {
  return apiRequest<MatchesListResponse>('/api/matches', { method: 'GET' });
}

export function fetchBallsSinceApi(
  matchId: string,
  since: number = 0,
  limit: number = 200,
): Promise<MatchBallsResponse> {
  const params = new URLSearchParams({
    since: String(Math.max(0, Math.floor(since))),
    limit: String(Math.min(500, Math.max(1, Math.floor(limit)))),
  });
  return apiRequest<MatchBallsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?${params.toString()}`,
    { method: 'GET' },
  );
}

export function simulateMatchApi(
  matchId: string,
  token: string,
  payload: {
    action?: 'ball' | 'burst' | 'pause' | 'resume';
    count?: number;
    outcome?: BallOutcomeKey;
  } = { action: 'ball' },
): Promise<SimulateResponse> {
  return apiRequest<SimulateResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export interface AskHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AskMatchResponse {
  answer: string;
  matchId: string;
  lastSeq: number;
  contextSeqs: number[];
}

export function askMatchAiApi(
  matchId: string,
  token: string,
  payload: {
    question: string;
    history?: AskHistoryTurn[];
    lastSeq?: number;
  },
): Promise<AskMatchResponse> {
  return apiRequest<AskMatchResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function submitPredictionApi(
  matchId: string,
  token: string,
  payload: {
    innings: number;
    over: number;
    bucket: import('../shared/predictionTypes.ts').PredictionBucket;
  },
): Promise<{ prediction: import('../shared/predictionTypes.ts').PredictionDTO }> {
  return apiRequest<{ prediction: import('../shared/predictionTypes.ts').PredictionDTO }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token,
  );
}

export function fetchMyPredictionsApi(
  matchId: string,
  token: string,
): Promise<import('../shared/predictionTypes.ts').MyPredictionsResponseDTO> {
  return apiRequest<import('../shared/predictionTypes.ts').MyPredictionsResponseDTO>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    { method: 'GET' },
    token,
  );
}

export function fetchLeaderboardApi(
  matchId: string,
): Promise<import('../shared/predictionTypes.ts').LeaderboardResponseDTO> {
  return apiRequest<import('../shared/predictionTypes.ts').LeaderboardResponseDTO>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    { method: 'GET' },
  );
}

export function fetchChatHistoryApi(
  matchId: string,
  limit: number = 50,
): Promise<import('../shared/chatTypes.ts').ChatHistoryResponseDTO> {
  const params = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))) });
  return apiRequest<import('../shared/chatTypes.ts').ChatHistoryResponseDTO>(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    { method: 'GET' },
  );
}

export function postChatMessageApi(
  matchId: string,
  token: string,
  text: string,
): Promise<import('../shared/chatTypes.ts').PostChatResponseDTO> {
  return apiRequest<import('../shared/chatTypes.ts').PostChatResponseDTO>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      body: JSON.stringify({ text }),
    },
    token,
  );
}
