import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  battingStats,
  bowlingStats,
  innings,
  liveBalls,
  liveMatches,
  type LiveBallRecord,
} from '../../db/schema.ts';
import type {
  BallEventDTO,
  BattingEntry,
  BowlingEntry,
  ExtraType,
  ScoreboardDTO,
  WicketType,
} from '../../shared/matchTypes.ts';
import {
  calculateRunRate,
  formatBadgeLabel,
  formatBallLabel,
  formatOvers,
} from './cricketRules.ts';

export function mapBallToDTO(ball: LiveBallRecord): BallEventDTO {
  const extraType = (ball.extraType as ExtraType | null) ?? null;
  const wicketType = (ball.wicketType as WicketType | null) ?? null;
  return {
    id: ball.id,
    matchId: ball.matchId,
    inningsId: ball.inningsId,
    inningsNumber: ball.inningsNumber,
    seq: ball.seq,
    overNumber: ball.overNumber,
    ballNumber: ball.ballNumber,
    overLabel: formatBallLabel(ball.overNumber, ball.ballNumber, ball.isLegal, extraType),
    batsman: ball.batsman,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    extraType,
    isWicket: ball.isWicket,
    wicketType,
    isLegal: ball.isLegal,
    totalRunsOnBall: ball.totalRunsOnBall,
    badgeLabel: formatBadgeLabel({
      runs: ball.runs,
      extras: ball.extras,
      extraType,
      isWicket: ball.isWicket,
    }),
    commentary: ball.commentary,
    createdAt: ball.createdAt.toISOString(),
  };
}

export async function buildScoreboardSnapshot(matchId: string): Promise<ScoreboardDTO | null> {
  const [match] = await db
    .select()
    .from(liveMatches)
    .where(eq(liveMatches.id, matchId))
    .limit(1);

  if (!match) {
    return null;
  }

  const [currentInningsRow] = await db
    .select()
    .from(innings)
    .where(
      and(
        eq(innings.matchId, match.id),
        eq(innings.inningsNumber, match.currentInnings),
      ),
    )
    .limit(1);

  const inningsId = currentInningsRow?.id ?? null;

  const [battingRows, bowlingRows, recentBallRows] = await Promise.all([
    inningsId
      ? db
          .select()
          .from(battingStats)
          .where(eq(battingStats.inningsId, inningsId))
          .orderBy(asc(battingStats.playerName))
      : Promise.resolve([]),
    inningsId
      ? db
          .select()
          .from(bowlingStats)
          .where(eq(bowlingStats.inningsId, inningsId))
          .orderBy(desc(bowlingStats.wickets), asc(bowlingStats.economy))
      : Promise.resolve([]),
    inningsId
      ? db
          .select()
          .from(liveBalls)
          .where(and(eq(liveBalls.matchId, match.id), eq(liveBalls.inningsId, inningsId)))
          .orderBy(desc(liveBalls.seq))
          .limit(6)
      : db
          .select()
          .from(liveBalls)
          .where(eq(liveBalls.matchId, match.id))
          .orderBy(desc(liveBalls.seq))
          .limit(6),
  ]);

  const totalRuns = currentInningsRow?.totalRuns ?? match.totalRuns;
  const totalWickets = currentInningsRow?.totalWickets ?? match.totalWickets;
  const totalLegalBalls = currentInningsRow?.legalBalls ?? match.totalLegalBalls;
  const extras = currentInningsRow?.extras ?? 0;
  const targetRuns = currentInningsRow?.targetRuns ?? match.targetRuns ?? null;
  const requiredRuns =
    targetRuns !== null ? Math.max(0, targetRuns - totalRuns) : null;

  const battingCard: BattingEntry[] = battingRows.map((row) => ({
    playerId: row.playerId,
    playerName: row.playerName,
    runs: row.runs,
    ballsFaced: row.ballsFaced,
    fours: row.fours,
    sixes: row.sixes,
    isOut: row.isOut,
    dismissalText: row.dismissalText,
    strikeRate: row.strikeRate,
    isOnStrike: !row.isOut && row.playerName === match.striker,
    isAtCrease:
      !row.isOut &&
      (row.playerName === match.striker || row.playerName === match.nonStriker),
  }));

  // Keep crease batters pinned at top, followed by highest runs scored.
  battingCard.sort((a, b) => {
    if (a.isAtCrease !== b.isAtCrease) return a.isAtCrease ? -1 : 1;
    if (a.isOnStrike !== b.isOnStrike) return a.isOnStrike ? -1 : 1;
    return b.runs - a.runs;
  });

  const bowlingCard: BowlingEntry[] = bowlingRows.map((row) => ({
    playerId: row.playerId,
    playerName: row.playerName,
    legalBalls: row.legalBalls,
    overs: formatOvers(row.legalBalls),
    runsConceded: row.runsConceded,
    wickets: row.wickets,
    economy: row.economy,
    isCurrentBowler: row.playerName === match.currentBowler,
  }));

  const currentBatsman =
    battingCard.find((entry) => entry.playerName === match.striker) ?? {
      playerId: '',
      playerName: match.striker,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissalText: null,
      strikeRate: 0,
      isOnStrike: true,
      isAtCrease: true,
    };

  const nonStriker =
    battingCard.find((entry) => entry.playerName === match.nonStriker) ?? {
      playerId: '',
      playerName: match.nonStriker,
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      isOut: false,
      dismissalText: null,
      strikeRate: 0,
      isOnStrike: false,
      isAtCrease: true,
    };

  const currentBowler =
    bowlingCard.find((entry) => entry.playerName === match.currentBowler) ?? {
      playerId: '',
      playerName: match.currentBowler,
      legalBalls: 0,
      overs: '0.0',
      runsConceded: 0,
      wickets: 0,
      economy: 0,
      isCurrentBowler: true,
    };

  const lastSixBalls = [...recentBallRows].reverse().map(mapBallToDTO);

  return {
    matchId: match.id,
    name: match.name,
    status: match.status,
    cycleNumber: match.cycleNumber,
    currentInnings: match.currentInnings,
    inningsStatus: currentInningsRow?.status ?? 'IN_PROGRESS',
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    totalRuns,
    totalWickets,
    totalLegalBalls,
    totalOversLimit: match.totalOversLimit,
    extras,
    scoreLabel: `${totalRuns}/${totalWickets}`,
    overs: formatOvers(totalLegalBalls),
    runRate: calculateRunRate(totalRuns, totalLegalBalls),
    targetRuns,
    requiredRuns,
    currentBatsman,
    nonStriker,
    currentBowler,
    lastSixBalls,
    battingCard,
    bowlingCard,
    lastSeq: match.lastSeq,
    simulatorPaused: match.simulatorPaused,
    updatedAt: match.updatedAt.toISOString(),
  };
}

export async function getMatchesWithScoreboards(): Promise<ScoreboardDTO[]> {
  const rows = await db.select().from(liveMatches).orderBy(asc(liveMatches.createdAt));
  const scoreboards: ScoreboardDTO[] = [];

  for (const row of rows) {
    const snapshot = await buildScoreboardSnapshot(row.id);
    if (snapshot) {
      scoreboards.push(snapshot);
    }
  }

  return scoreboards;
}

export async function getBallsSince(params: {
  matchId: string;
  since: number;
  limit: number;
}): Promise<BallEventDTO[] | null> {
  const [match] = await db
    .select({ id: liveMatches.id })
    .from(liveMatches)
    .where(eq(liveMatches.id, params.matchId))
    .limit(1);

  if (!match) {
    return null;
  }

  const rows = await db
    .select()
    .from(liveBalls)
    .where(
      and(eq(liveBalls.matchId, params.matchId), gt(liveBalls.seq, params.since)),
    )
    .orderBy(asc(liveBalls.seq))
    .limit(params.limit);

  return rows.map(mapBallToDTO);
}
