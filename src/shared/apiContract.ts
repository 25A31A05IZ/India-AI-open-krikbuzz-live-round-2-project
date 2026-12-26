export type ApiContractMethod = 'GET' | 'POST' | 'WS';

export interface ApiContractEndpoint {
  method: ApiContractMethod;
  path: string;
  auth: 'Public' | 'Authenticated' | 'Admin Only';
  summary: string;
  payload?: string;
  response?: string;
  status: 'Active' | 'Scheduled';
}

export const API_CONTRACT_ENDPOINTS: readonly ApiContractEndpoint[] = [
  {
    method: 'GET',
    path: '/api/health',
    auth: 'Public',
    summary: 'Service readiness probe returning exact JSON status.',
    response: '{"status":"ok"}',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/auth/signup',
    auth: 'Public',
    summary: 'Create a FAN account with bcrypt-hashed password in PostgreSQL.',
    payload: '{ name, email, password }',
    response: '{ token, user }',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/auth/login',
    auth: 'Public',
    summary: 'Verify credentials against PostgreSQL and issue signed JWT.',
    payload: '{ email, password }',
    response: '{ token, user }',
    status: 'Active',
  },
  {
    method: 'GET',
    path: '/api/matches',
    auth: 'Public',
    summary: 'Return active matches including the always-live demo match and scoreboard.',
    response: '{ matches: [...] }',
    status: 'Active',
  },
  {
    method: 'GET',
    path: '/api/matches/:id/balls?since=:seq',
    auth: 'Public',
    summary: 'Fetch sequential deliveries with seq > since in ascending order.',
    response: '{ balls: [...] }',
    status: 'Active',
  },
  {
    method: 'WS',
    path: '/ws?matchId=:id&since=:seq',
    auth: 'Authenticated',
    summary: 'JWT-authenticated WebSocket stream with missed-ball replay and live updates.',
    response: '{"type":"ball","seq":...,"ball":{...}}',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/matches/:id/predictions',
    auth: 'Authenticated',
    summary: 'Submit an over-by-over run bucket prediction (0-5, 6-10, 11+; FAN only).',
    payload: '{ innings, over, bucket }',
    response: '{ prediction }',
    status: 'Active',
  },
  {
    method: 'GET',
    path: '/api/matches/:id/leaderboard',
    auth: 'Public',
    summary: 'Retrieve ranked match prediction standings from PostgreSQL.',
    response: '{ matchId, scoringConfig, leaderboard: [...] }',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/matches/:id/chat',
    auth: 'Authenticated',
    summary: 'Post a rate-limited, AI-moderated fan chat message to the match room.',
    payload: '{ text }',
    response: '{ message }',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/matches/:id/ask',
    auth: 'Authenticated',
    summary: 'Query server-side Gemini match assistant grounded in live PostgreSQL data.',
    payload: '{ question, history?, lastSeq? }',
    response: '{ answer, matchId, lastSeq, contextSeqs }',
    status: 'Active',
  },
  {
    method: 'POST',
    path: '/api/matches/:id/simulate',
    auth: 'Admin Only',
    summary: 'Trigger delivery simulation or pause/resume auto-simulator (ADMIN only).',
    payload: '{ action?, count?, outcome? }',
    response: '{ ball?, scoreboard }',
    status: 'Active',
  },
];
