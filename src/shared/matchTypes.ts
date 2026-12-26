export type ExtraType = 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
export type WicketType = 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | 'STUMPED';

export type BallOutcomeKey =
  | 'DOT'
  | 'SINGLE'
  | 'DOUBLE'
  | 'THREE'
  | 'FOUR'
  | 'SIX'
  | 'WICKET'
  | 'WIDE'
  | 'NO_BALL'
  | 'BYE'
  | 'LEG_BYE';

export interface BallOutcomeSpec {
  key: BallOutcomeKey;
  weight: number;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  isLegal: boolean;
  label: string;
}

export interface BattingEntry {
  playerId: string;
  playerName: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText: string | null;
  strikeRate: number;
  isOnStrike: boolean;
  isAtCrease: boolean;
}

export interface BowlingEntry {
  playerId: string;
  playerName: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
  isCurrentBowler: boolean;
}

export interface BallEventDTO {
  id: string;
  matchId: string;
  inningsId: string;
  inningsNumber: number;
  seq: number;
  overNumber: number;
  ballNumber: number;
  overLabel: string;
  batsman: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  isLegal: boolean;
  totalRunsOnBall: number;
  badgeLabel: string;
  commentary: string;
  createdAt: string;
}

export interface ScoreboardDTO {
  matchId: string;
  name: string;
  status: string;
  cycleNumber: number;
  currentInnings: number;
  inningsStatus: string;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  totalWickets: number;
  totalLegalBalls: number;
  totalOversLimit: number;
  extras: number;
  scoreLabel: string;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  requiredRuns: number | null;
  currentBatsman: BattingEntry | null;
  nonStriker: BattingEntry | null;
  currentBowler: BowlingEntry | null;
  lastSixBalls: BallEventDTO[];
  battingCard: BattingEntry[];
  bowlingCard: BowlingEntry[];
  lastSeq: number;
  simulatorPaused: boolean;
  updatedAt: string;
}

export interface MatchesListResponse {
  matches: ScoreboardDTO[];
}

export interface MatchBallsResponse {
  balls: BallEventDTO[];
}

export interface SimulateResponse {
  status: 'simulated' | 'paused' | 'resumed';
  ball?: BallEventDTO;
  balls?: BallEventDTO[];
  scoreboard: ScoreboardDTO;
}
