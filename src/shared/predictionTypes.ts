export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionOption {
  value: PredictionBucket;
  label: string;
  description: string;
}

export const PREDICTION_OPTIONS: readonly PredictionOption[] = [
  { value: '0-5', label: '0–5 runs', description: 'Tight over (including extras)' },
  { value: '6-10', label: '6–10 runs', description: 'Balanced over (including extras)' },
  { value: '11+', label: '11+ runs', description: 'Big over (including extras)' },
] as const;

export const VALID_PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function classifyRunsBucket(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  return '11+';
}

export function formatBucketLabel(bucket: string): string {
  if (bucket === '0-5') return '0–5 runs';
  if (bucket === '6-10') return '6–10 runs';
  if (bucket === '11+') return '11+ runs';
  return bucket;
}

export interface ScoringConfigDTO {
  correctPoints: number;
  incorrectPoints: number;
  configured: boolean;
  note: string;
}

export interface PredictionDTO {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  bucketLabel: string;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  isCorrect: boolean | null;
  pointsAwarded: number | null;
  settled: boolean;
  settledAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  settledPredictions: number;
  pendingPredictions: number;
  accuracyPct: number;
  lastSettledAt: string | null;
}

export interface LeaderboardResponseDTO {
  matchId: string;
  scoringConfig: ScoringConfigDTO;
  leaderboard: LeaderboardEntryDTO[];
}

export interface MyPredictionsResponseDTO {
  matchId: string;
  currentInnings: number;
  currentOver: number;
  nextOpenOver: number;
  totalOversLimit: number;
  targetOverLocked: boolean;
  scoringConfig: ScoringConfigDTO;
  predictions: PredictionDTO[];
}
