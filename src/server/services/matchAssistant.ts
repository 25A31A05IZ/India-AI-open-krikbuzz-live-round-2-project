import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  innings,
  liveBalls,
  liveMatches,
} from '../../db/schema.ts';
import type { BallEventDTO, ScoreboardDTO } from '../../shared/matchTypes.ts';
import { formatOvers } from './cricketRules.ts';
import { generateGeminiAnswer, type GeminiAnswerGenerator } from './gemini.ts';
import { buildScoreboardSnapshot, mapBallToDTO } from './scoreboard.ts';

export const UNAVAILABLE_INFO_MESSAGE =
  'This information is not available in the current match data.';

export interface AssistantHistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface OverSummaryDTO {
  overNumber: number; // 1-indexed display over number (e.g., over 1 = balls 0.1..0.6)
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  bowler: string;
  balls: Array<{
    seq: number;
    overLabel: string;
    badgeLabel: string;
    runs: number;
    extras: number;
    extraType: string | null;
    isWicket: boolean;
    batsman: string;
    bowler: string;
  }>;
}

export interface MatchAssistantContext {
  matchId: string;
  matchName: string;
  status: string;
  currentInnings: number;
  cycleNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  score: string;
  totalRuns: number;
  totalWickets: number;
  totalLegalBalls: number;
  totalOversLimit: number;
  overs: string;
  runRate: number;
  extras: number;
  targetRuns: number | null;
  requiredRuns: number | null;
  lastSeq: number;
  topScorer: {
    playerName: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
    isOut: boolean;
  } | null;
  topWicketTaker: {
    playerName: string;
    wickets: number;
    runsConceded: number;
    overs: string;
    economy: number;
  } | null;
  currentBatsman: {
    playerName: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
  } | null;
  nonStriker: {
    playerName: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    strikeRate: number;
  } | null;
  currentBowler: {
    playerName: string;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: number;
  } | null;
  previousOver: OverSummaryDTO | null;
  currentOver: OverSummaryDTO | null;
  lastSixBalls: Array<{
    seq: number;
    overLabel: string;
    badgeLabel: string;
    batsman: string;
    bowler: string;
    runs: number;
    extras: number;
    extraType: string | null;
    isWicket: boolean;
    wicketType: string | null;
    isLegal: boolean;
    totalRunsOnBall: number;
    commentary: string;
  }>;
  battingCard: ScoreboardDTO['battingCard'];
  bowlingCard: ScoreboardDTO['bowlingCard'];
  previousInningsSummary: Array<{
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    score: string;
    overs: string;
    extras: number;
    status: string;
  }>;
  unavailableFields: string[];
  contextSeqs: number[];
}

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match "${matchId}" not found.`);
    this.name = 'MatchNotFoundError';
  }
}

function summarizeOver(overIndex: number, ballsInOver: BallEventDTO[]): OverSummaryDTO | null {
  if (ballsInOver.length === 0) return null;

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;
  let dotBalls = 0;

  for (const ball of ballsInOver) {
    totalRuns += ball.totalRunsOnBall;
    extras += ball.extras;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
    if (ball.runs === 4) fours += 1;
    if (ball.runs === 6) sixes += 1;
    if (ball.isLegal && ball.totalRunsOnBall === 0 && !ball.isWicket) dotBalls += 1;
  }

  return {
    overNumber: overIndex + 1,
    totalRuns,
    wickets,
    legalBalls,
    extras,
    fours,
    sixes,
    dotBalls,
    bowler: ballsInOver[ballsInOver.length - 1]?.bowler ?? '',
    balls: ballsInOver.map((b) => ({
      seq: b.seq,
      overLabel: b.overLabel,
      badgeLabel: b.badgeLabel,
      runs: b.runs,
      extras: b.extras,
      extraType: b.extraType,
      isWicket: b.isWicket,
      batsman: b.batsman,
      bowler: b.bowler,
    })),
  };
}

export async function buildMatchAssistantContext(
  matchId: string,
): Promise<MatchAssistantContext> {
  const scoreboard = await buildScoreboardSnapshot(matchId);
  if (!scoreboard) {
    throw new MatchNotFoundError(matchId);
  }

  const [matchRow] = await db
    .select({ id: liveMatches.id })
    .from(liveMatches)
    .where(eq(liveMatches.id, matchId))
    .limit(1);

  if (!matchRow) {
    throw new MatchNotFoundError(matchId);
  }

  const allInningsRows = await db
    .select()
    .from(innings)
    .where(eq(innings.matchId, matchId))
    .orderBy(asc(innings.inningsNumber));

  const currentInningsRow = allInningsRows.find(
    (row) => row.inningsNumber === scoreboard.currentInnings,
  );

  // Pull up to the latest 30 deliveries of the current innings (plenty for last 6 balls, current over, and previous completed over).
  const currentInningsBallsDesc = currentInningsRow
    ? await db
        .select()
        .from(liveBalls)
        .where(
          and(
            eq(liveBalls.matchId, matchId),
            eq(liveBalls.inningsId, currentInningsRow.id),
          ),
        )
        .orderBy(desc(liveBalls.seq))
        .limit(30)
    : [];

  const recentBallsChrono = [...currentInningsBallsDesc].reverse().map(mapBallToDTO);

  const completedOvers = Math.floor(scoreboard.totalLegalBalls / 6);
  const currentOverIndex = completedOvers;
  const previousCompletedOverIndex = completedOvers - 1;

  const previousOverBalls =
    previousCompletedOverIndex >= 0
      ? recentBallsChrono.filter((b) => b.overNumber === previousCompletedOverIndex)
      : [];

  // Fallback query if previous completed over had >30 balls since then (unlikely in cricket, safe guard).
  const resolvedPreviousOverBalls =
    previousCompletedOverIndex >= 0 && previousOverBalls.length === 0 && currentInningsRow
      ? (
          await db
            .select()
            .from(liveBalls)
            .where(
              and(
                eq(liveBalls.matchId, matchId),
                eq(liveBalls.inningsId, currentInningsRow.id),
                eq(liveBalls.overNumber, previousCompletedOverIndex),
              ),
            )
            .orderBy(asc(liveBalls.seq))
        ).map(mapBallToDTO)
      : previousOverBalls;

  const currentOverBalls = recentBallsChrono.filter(
    (b) => b.overNumber === currentOverIndex,
  );

  const previousOver =
    previousCompletedOverIndex >= 0
      ? summarizeOver(previousCompletedOverIndex, resolvedPreviousOverBalls)
      : null;

  const currentOver =
    currentOverBalls.length > 0 ? summarizeOver(currentOverIndex, currentOverBalls) : null;

  const lastSixBalls = scoreboard.lastSixBalls.map((b) => ({
    seq: b.seq,
    overLabel: b.overLabel,
    badgeLabel: b.badgeLabel,
    batsman: b.batsman,
    bowler: b.bowler,
    runs: b.runs,
    extras: b.extras,
    extraType: b.extraType,
    isWicket: b.isWicket,
    wicketType: b.wicketType,
    isLegal: b.isLegal,
    totalRunsOnBall: b.totalRunsOnBall,
    commentary: b.commentary,
  }));

  // Compute exact top scorer from stored batting_stats.
  const battersWithBallsOrRuns = scoreboard.battingCard.filter(
    (b) => b.runs > 0 || b.ballsFaced > 0,
  );
  const topScorerEntry =
    battersWithBallsOrRuns.length > 0
      ? [...battersWithBallsOrRuns].sort((a, b) => {
          if (b.runs !== a.runs) return b.runs - a.runs;
          return a.ballsFaced - b.ballsFaced;
        })[0] ?? null
      : null;

  // Compute exact top wicket taker from stored bowling_stats.
  const bowlersWithWickets = scoreboard.bowlingCard.filter((b) => b.wickets > 0);
  const topWicketEntry =
    bowlersWithWickets.length > 0
      ? [...bowlersWithWickets].sort((a, b) => {
          if (b.wickets !== a.wickets) return b.wickets - a.wickets;
          return a.economy - b.economy;
        })[0] ?? null
      : null;

  const previousInningsSummary = allInningsRows
    .filter((row) => row.inningsNumber < scoreboard.currentInnings)
    .slice(-2)
    .map((row) => ({
      inningsNumber: row.inningsNumber,
      battingTeam: row.battingTeam,
      bowlingTeam: row.bowlingTeam,
      score: `${row.totalRuns}/${row.totalWickets}`,
      overs: formatOvers(row.legalBalls),
      extras: row.extras,
      status: row.status,
    }));

  const unavailableFields: string[] = [];
  if (scoreboard.lastSixBalls.length === 0) unavailableFields.push('lastSixBalls');
  if (!topScorerEntry) unavailableFields.push('topScorer');
  if (!topWicketEntry) unavailableFields.push('topWicketTaker');
  if (!previousOver) unavailableFields.push('previousOver');
  if (scoreboard.targetRuns === null) unavailableFields.push('targetRuns', 'requiredRuns');
  if (scoreboard.battingCard.length === 0) unavailableFields.push('battingCard');
  if (scoreboard.bowlingCard.length === 0) unavailableFields.push('bowlingCard');
  // Explicitly note fields never recorded in this database schema.
  unavailableFields.push(
    'venue',
    'weather',
    'pitchReport',
    'tossWinner',
    'umpireNames',
    'playerInjuries',
    'headToHeadHistory',
    'winProbability',
    'futurePredictions',
  );

  const contextSeqSet = new Set<number>();
  for (const b of lastSixBalls) contextSeqSet.add(b.seq);
  if (previousOver) {
    for (const b of previousOver.balls) contextSeqSet.add(b.seq);
  }
  const contextSeqs = [...contextSeqSet].sort((a, b) => a - b);

  return {
    matchId: scoreboard.matchId,
    matchName: scoreboard.name,
    status: scoreboard.status,
    currentInnings: scoreboard.currentInnings,
    cycleNumber: scoreboard.cycleNumber,
    battingTeam: scoreboard.battingTeam,
    bowlingTeam: scoreboard.bowlingTeam,
    score: scoreboard.scoreLabel,
    totalRuns: scoreboard.totalRuns,
    totalWickets: scoreboard.totalWickets,
    totalLegalBalls: scoreboard.totalLegalBalls,
    totalOversLimit: scoreboard.totalOversLimit,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
    extras: scoreboard.extras,
    targetRuns: scoreboard.targetRuns,
    requiredRuns: scoreboard.requiredRuns,
    lastSeq: scoreboard.lastSeq,
    topScorer: topScorerEntry
      ? {
          playerName: topScorerEntry.playerName,
          runs: topScorerEntry.runs,
          ballsFaced: topScorerEntry.ballsFaced,
          fours: topScorerEntry.fours,
          sixes: topScorerEntry.sixes,
          strikeRate: topScorerEntry.strikeRate,
          isOut: topScorerEntry.isOut,
        }
      : null,
    topWicketTaker: topWicketEntry
      ? {
          playerName: topWicketEntry.playerName,
          wickets: topWicketEntry.wickets,
          runsConceded: topWicketEntry.runsConceded,
          overs: topWicketEntry.overs,
          economy: topWicketEntry.economy,
        }
      : null,
    currentBatsman:
      scoreboard.currentBatsman?.playerName
        ? {
            playerName: scoreboard.currentBatsman.playerName,
            runs: scoreboard.currentBatsman.runs,
            ballsFaced: scoreboard.currentBatsman.ballsFaced,
            fours: scoreboard.currentBatsman.fours,
            sixes: scoreboard.currentBatsman.sixes,
            strikeRate: scoreboard.currentBatsman.strikeRate,
          }
        : null,
    nonStriker:
      scoreboard.nonStriker?.playerName
        ? {
            playerName: scoreboard.nonStriker.playerName,
            runs: scoreboard.nonStriker.runs,
            ballsFaced: scoreboard.nonStriker.ballsFaced,
            fours: scoreboard.nonStriker.fours,
            sixes: scoreboard.nonStriker.sixes,
            strikeRate: scoreboard.nonStriker.strikeRate,
          }
        : null,
    currentBowler:
      scoreboard.currentBowler?.playerName
        ? {
            playerName: scoreboard.currentBowler.playerName,
            overs: scoreboard.currentBowler.overs,
            runsConceded: scoreboard.currentBowler.runsConceded,
            wickets: scoreboard.currentBowler.wickets,
            economy: scoreboard.currentBowler.economy,
          }
        : null,
    previousOver,
    currentOver,
    lastSixBalls,
    battingCard: scoreboard.battingCard,
    bowlingCard: scoreboard.bowlingCard,
    previousInningsSummary,
    unavailableFields,
    contextSeqs,
  };
}

export function buildAssistantPrompts(params: {
  context: MatchAssistantContext;
  question: string;
  history?: AssistantHistoryMessage[];
}): { systemInstruction: string; prompt: string } {
  const systemInstruction = [
    'You are the Krikbuzz Live Match Assistant.',
    'Answer strictly using the verified PostgreSQL match context JSON provided by the server.',
    'Never invent, guess, extrapolate, or calculate unsupported statistics or external cricket facts (such as venue, weather, pitch conditions, toss, umpires, injuries, head-to-head history, win probability, or future outcomes).',
    `If the requested information is missing, null, empty, or listed in "unavailableFields", respond with exactly: "${UNAVAILABLE_INFO_MESSAGE}"`,
    'Keep answers short, crisp, and natural (2 to 4 concise sentences, or a compact list when summarizing deliveries).',
    'Always cite exact stored statistics (runs, wickets, overs, run rate, strike rate, economy) and reference ball sequence numbers (e.g., #101) when describing deliveries.',
    'Use pre-computed fields directly (topScorer, topWicketTaker, previousOver, currentOver, lastSixBalls, runRate, score). Do not recalculate them differently.',
  ].join('\n');

  const safeHistory = (params.history ?? []).slice(-6);
  const historySection =
    safeHistory.length > 0
      ? `\nRECENT CONVERSATION (for context only; always trust the live match JSON above):\n${safeHistory
          .map((m) => `${m.role === 'user' ? 'Fan' : 'Assistant'}: ${m.text}`)
          .join('\n')}\n`
      : '';

  const prompt = [
    `VERIFIED LIVE MATCH DATA (matchId="${params.context.matchId}", lastSeq=${params.context.lastSeq}):`,
    JSON.stringify(params.context, null, 2),
    historySection,
    `FAN QUESTION: ${params.question}`,
  ].join('\n');

  return { systemInstruction, prompt };
}

export interface AskMatchResult {
  answer: string;
  matchId: string;
  lastSeq: number;
  contextSeqs: number[];
}

export async function answerMatchQuestion(params: {
  matchId: string;
  question: string;
  history?: AssistantHistoryMessage[];
  generator?: GeminiAnswerGenerator;
}): Promise<AskMatchResult> {
  const context = await buildMatchAssistantContext(params.matchId);
  const { systemInstruction, prompt } = buildAssistantPrompts({
    context,
    question: params.question,
    history: params.history,
  });

  const generate = params.generator ?? generateGeminiAnswer;
  const answer = await generate({ systemInstruction, prompt });

  return {
    answer,
    matchId: context.matchId,
    lastSeq: context.lastSeq,
    contextSeqs: context.contextSeqs,
  };
}
