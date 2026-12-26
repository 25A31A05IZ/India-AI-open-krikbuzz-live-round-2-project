import type {
  BallOutcomeKey,
  BallOutcomeSpec,
  ExtraType,
  WicketType,
} from '../../shared/matchTypes.ts';

export const TEAM_A = 'Mumbai Mariners';
export const TEAM_B = 'Bengaluru Strikers';

export interface SquadMember {
  name: string;
  role: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER';
  battingOrder: number;
}

export const TEAM_SQUADS: Record<string, readonly SquadMember[]> = {
  [TEAM_A]: [
    { name: 'Rohan Kulkarni', role: 'BATTER', battingOrder: 1 },
    { name: 'Arjun Deshmukh', role: 'WICKET_KEEPER', battingOrder: 2 },
    { name: 'Vikram Nair', role: 'BATTER', battingOrder: 3 },
    { name: 'Kabir Mehta', role: 'BATTER', battingOrder: 4 },
    { name: 'Siddharth Rao', role: 'ALL_ROUNDER', battingOrder: 5 },
    { name: 'Harshvardhan Joshi', role: 'ALL_ROUNDER', battingOrder: 6 },
    { name: 'Pranav Iyer', role: 'ALL_ROUNDER', battingOrder: 7 },
    { name: 'Devansh Patil', role: 'BOWLER', battingOrder: 8 },
    { name: 'Nikhil Verma', role: 'BOWLER', battingOrder: 9 },
    { name: 'Karan Chatterjee', role: 'BOWLER', battingOrder: 10 },
    { name: 'Tanmay Saxena', role: 'BOWLER', battingOrder: 11 },
  ],
  [TEAM_B]: [
    { name: 'Aarav Gowda', role: 'BATTER', battingOrder: 1 },
    { name: 'Yashwant Reddy', role: 'WICKET_KEEPER', battingOrder: 2 },
    { name: 'Ishaan Shetty', role: 'BATTER', battingOrder: 3 },
    { name: 'Aditya Menon', role: 'BATTER', battingOrder: 4 },
    { name: 'Varun Krishnan', role: 'ALL_ROUNDER', battingOrder: 5 },
    { name: 'Dhruv Hegde', role: 'ALL_ROUNDER', battingOrder: 6 },
    { name: 'Anirudh Murthy', role: 'ALL_ROUNDER', battingOrder: 7 },
    { name: 'Karthik Subramanian', role: 'BOWLER', battingOrder: 8 },
    { name: 'Mayank Bhat', role: 'BOWLER', battingOrder: 9 },
    { name: 'Saurabh Mishra', role: 'BOWLER', battingOrder: 10 },
    { name: 'Ritesh Bansal', role: 'BOWLER', battingOrder: 11 },
  ],
};

// Configurable probability distribution (weights sum to 100).
export const DEFAULT_BALL_PROBABILITIES: readonly BallOutcomeSpec[] = [
  { key: 'DOT', weight: 28, runs: 0, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '0' },
  { key: 'SINGLE', weight: 26, runs: 1, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '1' },
  { key: 'DOUBLE', weight: 10, runs: 2, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '2' },
  { key: 'THREE', weight: 2, runs: 3, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '3' },
  { key: 'FOUR', weight: 11, runs: 4, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '4' },
  { key: 'SIX', weight: 6, runs: 6, extras: 0, extraType: null, isWicket: false, isLegal: true, label: '6' },
  { key: 'WICKET', weight: 5, runs: 0, extras: 0, extraType: null, isWicket: true, isLegal: true, label: 'W' },
  { key: 'WIDE', weight: 4, runs: 0, extras: 1, extraType: 'WIDE', isWicket: false, isLegal: false, label: 'Wd' },
  { key: 'NO_BALL', weight: 3, runs: 1, extras: 1, extraType: 'NO_BALL', isWicket: false, isLegal: false, label: 'Nb+1' },
  { key: 'BYE', weight: 2, runs: 0, extras: 1, extraType: 'BYE', isWicket: false, isLegal: true, label: '1b' },
  { key: 'LEG_BYE', weight: 3, runs: 0, extras: 1, extraType: 'LEG_BYE', isWicket: false, isLegal: true, label: '1lb' },
];

export const OUTCOME_BY_KEY: Record<BallOutcomeKey, BallOutcomeSpec> =
  DEFAULT_BALL_PROBABILITIES.reduce(
    (acc, spec) => {
      acc[spec.key] = spec;
      return acc;
    },
    {} as Record<BallOutcomeKey, BallOutcomeSpec>,
  );

const WICKET_TYPES: readonly WicketType[] = [
  'CAUGHT',
  'BOWLED',
  'LBW',
  'RUN_OUT',
  'STUMPED',
];

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) return 0;
  return Number(((runs / ballsFaced) * 100).toFixed(2));
}

export function calculateEconomy(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runsConceded * 6) / legalBalls).toFixed(2));
}

export function formatBallLabel(
  overNumber: number,
  ballNumber: number,
  isLegal: boolean,
  extraType: ExtraType | null,
): string {
  const base = `${overNumber}.${ballNumber}`;
  if (isLegal) return base;
  if (extraType === 'WIDE') return `${base} wd`;
  if (extraType === 'NO_BALL') return `${base} nb`;
  return base;
}

export function formatBadgeLabel(params: {
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
}): string {
  if (params.isWicket) return 'W';
  if (params.extraType === 'WIDE') return params.extras > 1 ? `Wd+${params.extras - 1}` : 'Wd';
  if (params.extraType === 'NO_BALL') return params.runs > 0 ? `Nb+${params.runs}` : 'Nb';
  if (params.extraType === 'BYE') return `${params.extras}b`;
  if (params.extraType === 'LEG_BYE') return `${params.extras}lb`;
  return String(params.runs);
}

/**
 * Determines whether striker and non-striker swap ends after a delivery.
 * Crossing runs (bat runs, byes, leg-byes) swap on odd values.
 * A legal delivery completing an over swaps ends again.
 */
export function shouldRotateStrike(params: {
  crossingRuns: number;
  completedOver: boolean;
}): boolean {
  const swappedByRuns = params.crossingRuns % 2 === 1;
  return params.completedOver ? !swappedByRuns : swappedByRuns;
}

/**
 * Calculates bowler runs conceded per cricket scoring laws:
 * bat runs, wides, and no-balls count against the bowler; byes and leg-byes do not.
 */
export function calculateBowlerRunsConceded(
  runs: number,
  extras: number,
  extraType: ExtraType | null,
): number {
  if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    return 0;
  }
  return runs + extras;
}

export function doesBallCountAsBatterFaced(extraType: ExtraType | null): boolean {
  return extraType !== 'WIDE';
}

export function doesWicketCreditBowler(wicketType: WicketType | null): boolean {
  return wicketType !== null && wicketType !== 'RUN_OUT';
}

export function selectWeightedOutcome(
  probabilities: readonly BallOutcomeSpec[] = DEFAULT_BALL_PROBABILITIES,
  randomValue: number = Math.random(),
): BallOutcomeSpec {
  const totalWeight = probabilities.reduce((sum, item) => sum + item.weight, 0);
  const clamped = Math.max(0, Math.min(0.999999, randomValue));
  let cursor = clamped * totalWeight;
  for (const spec of probabilities) {
    cursor -= spec.weight;
    if (cursor < 0) {
      return spec;
    }
  }
  return probabilities[0]!;
}

export function pickWicketType(randomValue: number = Math.random()): WicketType {
  const idx = Math.floor(Math.max(0, Math.min(0.999999, randomValue)) * WICKET_TYPES.length);
  return WICKET_TYPES[idx] ?? 'CAUGHT';
}

export function buildCommentary(params: {
  bowler: string;
  batsman: string;
  outcome: BallOutcomeKey;
  runs: number;
  extras: number;
  wicketType: WicketType | null;
}): string {
  const { bowler, batsman, outcome, runs, extras, wicketType } = params;
  switch (outcome) {
    case 'DOT':
      return `${bowler} to ${batsman}, no run. Good length outside off, defended solidly toward cover.`;
    case 'SINGLE':
      return `${bowler} to ${batsman}, 1 run. Worked neatly off the pads into the gap at mid-wicket.`;
    case 'DOUBLE':
      return `${bowler} to ${batsman}, 2 runs. Crisp drive through extra cover, they push hard for the second.`;
    case 'THREE':
      return `${bowler} to ${batsman}, 3 runs. Timed brilliantly past mid-off; deep fielder reels it in inside the rope.`;
    case 'FOUR':
      return `${bowler} to ${batsman}, FOUR! Pierces the infield with a textbook cover drive racing to the boundary.`;
    case 'SIX':
      return `${bowler} to ${batsman}, SIX! Launched high and handsome over long-on into the lower tier.`;
    case 'WICKET':
      if (wicketType === 'BOWLED') {
        return `${bowler} to ${batsman}, OUT! Clean bowled! Rattles the off stump with a sharp nip-backer.`;
      }
      if (wicketType === 'LBW') {
        return `${bowler} to ${batsman}, OUT! LBW! Trapped right in front playing across the line.`;
      }
      if (wicketType === 'RUN_OUT') {
        return `${bowler} to ${batsman}, OUT! Run out! Direct hit at the striker's end catches the batter short.`;
      }
      if (wicketType === 'STUMPED') {
        return `${bowler} to ${batsman}, OUT! Stumped! Beaten in the flight and the keeper whips off the bails.`;
      }
      return `${bowler} to ${batsman}, OUT! Caught! Sliced straight into safe hands inside the circle.`;
    case 'WIDE':
      return `${bowler} to ${batsman}, wide ball. Drifts down the leg side, ${extras} extra added.`;
    case 'NO_BALL':
      return `${bowler} to ${batsman}, no ball! Overstepped the crease; ${runs} run off the bat plus ${extras} extra.`;
    case 'BYE':
      return `${bowler} to ${batsman}, ${extras} bye. Beats the bat and the keeper can't gather cleanly.`;
    case 'LEG_BYE':
      return `${bowler} to ${batsman}, ${extras} leg bye. Deflects off the thigh pad into open space behind square.`;
  }
}

export function buildDismissalText(bowler: string, wicketType: WicketType): string {
  switch (wicketType) {
    case 'BOWLED':
      return `b ${bowler}`;
    case 'LBW':
      return `lbw b ${bowler}`;
    case 'STUMPED':
      return `st keeper b ${bowler}`;
    case 'RUN_OUT':
      return 'run out';
    case 'CAUGHT':
    default:
      return `c fielder b ${bowler}`;
  }
}
