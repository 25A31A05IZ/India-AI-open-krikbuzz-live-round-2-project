export type AppPage =
  | 'home'
  | 'auth'
  | 'live'
  | 'commentary'
  | 'predictions'
  | 'leaderboard'
  | 'chat'
  | 'ask'
  | 'admin';

export interface PageMeta {
  id: AppPage;
  label: string;
  title: string;
  shortDescription: string;
  endpoint?: string;
}

export const APP_PAGES: readonly PageMeta[] = [
  {
    id: 'home',
    label: 'Match Centre',
    title: 'Krikbuzz Live Match Centre',
    shortDescription: 'Overview of the platform architecture, module directory, and API contract.',
  },
  {
    id: 'live',
    label: 'Live',
    title: 'Live Match Dashboard',
    shortDescription: 'Real-time scoreboard, innings summary, and fixture selection.',
    endpoint: 'GET /api/matches',
  },
  {
    id: 'commentary',
    label: 'Commentary',
    title: 'Ball-by-Ball Commentary',
    shortDescription: 'Sequential delivery feed with incremental replay support.',
    endpoint: 'GET /api/matches/:id/balls?since=:seq',
  },
  {
    id: 'predictions',
    label: 'Predictions',
    title: 'Over Predictions',
    shortDescription: 'Submit per-over run bucket calls before deliveries begin.',
    endpoint: 'POST /api/matches/:id/predictions',
  },
  {
    id: 'leaderboard',
    label: 'Leaderboard',
    title: 'Prediction Leaderboard',
    shortDescription: 'Ranked fan standings scored from verified over outcomes.',
    endpoint: 'GET /api/matches/:id/leaderboard',
  },
  {
    id: 'chat',
    label: 'Fan Chat',
    title: 'Match Room Fan Chat',
    shortDescription: 'Persistent discussion room scoped to each fixture.',
    endpoint: 'POST /api/matches/:id/chat',
  },
  {
    id: 'ask',
    label: 'Ask AI',
    title: 'Ask the Match AI',
    shortDescription: 'Server-side Gemini analytics grounded strictly in match records.',
    endpoint: 'POST /api/matches/:id/ask',
  },
  {
    id: 'auth',
    label: 'Sign In',
    title: 'Fan Account Access',
    shortDescription: 'Secure signup and sign-in for predictions, chat, and match queries.',
    endpoint: 'POST /api/auth/login',
  },
  {
    id: 'admin',
    label: 'Admin',
    title: 'Admin Operations',
    shortDescription: 'Role-protected match creation and delivery simulation controls.',
    endpoint: 'POST /api/matches/:id/simulate',
  },
];

export const HERO_IMAGES = {
  stadium: '/src/assets/images/hero_cricket_stadium_1798287759153.jpg',
  pitch: '/src/assets/images/cricket_match_pitch_1798287759994.jpg',
  bowl: '/src/assets/images/cricket_analytics_bowl_1798287758130.jpg',
} as const;
