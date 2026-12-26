import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  battingStats,
  bowlingStats,
  innings,
  liveBalls,
  liveMatches,
  players,
  type PlayerRecord,
} from '../../db/schema.ts';
import type { BallEventDTO, BallOutcomeKey, ScoreboardDTO } from '../../shared/matchTypes.ts';
import {
  buildCommentary,
  buildDismissalText,
  calculateBowlerRunsConceded,
  calculateEconomy,
  calculateStrikeRate,
  DEFAULT_BALL_PROBABILITIES,
  doesBallCountAsBatterFaced,
  doesWicketCreditBowler,
  formatOvers,
  OUTCOME_BY_KEY,
  pickWicketType,
  selectWeightedOutcome,
  shouldRotateStrike,
  TEAM_A,
  TEAM_B,
  TEAM_SQUADS,
} from './cricketRules.ts';
import { buildScoreboardSnapshot, mapBallToDTO } from './scoreboard.ts';
import { settleOverPredictionsInTx } from './predictions.ts';

export const DEMO_MATCH_ID = 'demo';
const DEMO_INTERVAL_MS = 3000;

export type BallEventListener = (event: {
  matchId: string;
  ball: BallEventDTO;
  scoreboard: ScoreboardDTO;
  persistedAt: number;
}) => void;

const ballListeners = new Set<BallEventListener>();

// Integration hook connecting committed DB transactions to the WebSocket engine.
export function subscribeBallEvent(listener: BallEventListener): () => void {
  ballListeners.add(listener);
  return () => {
    ballListeners.delete(listener);
  };
}

function emitBallEvent(event: {
  matchId: string;
  ball: BallEventDTO;
  scoreboard: ScoreboardDTO;
  persistedAt: number;
}): void {
  for (const listener of ballListeners) {
    try {
      listener(event);
    } catch (error) {
      console.error('Ball event listener error:', error);
    }
  }
}

async function seedSquads(): Promise<void> {
  const values: {
    name: string;
    team: string;
    role: string;
    battingOrder: number;
  }[] = [];

  for (const [team, members] of Object.entries(TEAM_SQUADS)) {
    for (const member of members) {
      values.push({
        name: member.name,
        team,
        role: member.role,
        battingOrder: member.battingOrder,
      });
    }
  }

  await db.insert(players).values(values).onConflictDoNothing();
}

function getBowlersForTeam(teamPlayers: PlayerRecord[]): PlayerRecord[] {
  const bowlers = teamPlayers.filter(
    (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER',
  );
  return bowlers.length > 0 ? bowlers : teamPlayers;
}

export async function ensureMatchExists(options: {
  matchId: string;
  name?: string;
  totalOversLimit?: number;
  battingTeam?: string;
  bowlingTeam?: string;
}): Promise<void> {
  await seedSquads();

  const battingTeam = options.battingTeam ?? TEAM_A;
  const bowlingTeam = options.bowlingTeam ?? TEAM_B;
  const totalOversLimit = options.totalOversLimit ?? 20;

  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: liveMatches.id })
      .from(liveMatches)
      .where(eq(liveMatches.id, options.matchId))
      .limit(1);

    if (existing) {
      return;
    }

    const battingPlayers = await tx
      .select()
      .from(players)
      .where(eq(players.team, battingTeam))
      .orderBy(asc(players.battingOrder));
    const bowlingPlayers = await tx
      .select()
      .from(players)
      .where(eq(players.team, bowlingTeam))
      .orderBy(asc(players.battingOrder));

    const openingStriker = battingPlayers[0]?.name ?? 'Opener 1';
    const openingNonStriker = battingPlayers[1]?.name ?? 'Opener 2';
    const bowlerPool = getBowlersForTeam(bowlingPlayers);
    const openingBowler = bowlerPool[0]?.name ?? 'Bowler 1';

    const now = new Date();
    await tx.insert(liveMatches).values({
      id: options.matchId,
      name:
        options.name ??
        `${TEAM_A} vs ${TEAM_B} — Live T20 Showcase`,
      status: 'LIVE',
      currentInnings: 1,
      battingTeam,
      bowlingTeam,
      totalRuns: 0,
      totalWickets: 0,
      totalLegalBalls: 0,
      totalOversLimit,
      striker: openingStriker,
      nonStriker: openingNonStriker,
      currentBowler: openingBowler,
      lastSeq: 0,
      cycleNumber: 1,
      targetRuns: null,
      simulatorPaused: false,
      createdAt: now,
      updatedAt: now,
    });

    await tx.insert(innings).values({
      matchId: options.matchId,
      inningsNumber: 1,
      battingTeam,
      bowlingTeam,
      totalRuns: 0,
      totalWickets: 0,
      legalBalls: 0,
      extras: 0,
      targetRuns: null,
      status: 'IN_PROGRESS',
      createdAt: now,
      updatedAt: now,
    });
  });
}

export async function ensureDemoMatchExists(): Promise<void> {
  await ensureMatchExists({
    matchId: DEMO_MATCH_ID,
    name: `${TEAM_A} vs ${TEAM_B} — Always-Live Demo T20`,
    totalOversLimit: 20,
    battingTeam: TEAM_A,
    bowlingTeam: TEAM_B,
  });
}

export interface SimulateBallOptions {
  forcedOutcome?: BallOutcomeKey;
}

export async function simulateNextBall(
  matchId: string,
  options: SimulateBallOptions = {},
): Promise<{ ball: BallEventDTO; scoreboard: ScoreboardDTO }> {
  const insertedBall = await db.transaction(async (tx) => {
    // Row-level lock prevents concurrent workers from issuing duplicate seq numbers or racing scores.
    const lockResult = await tx.execute(
      sql`SELECT id FROM live_matches WHERE id = ${matchId} FOR UPDATE`,
    );
    if (!lockResult.rows || lockResult.rows.length === 0) {
      const notFound = new Error(`Match "${matchId}" not found.`);
      notFound.name = 'MatchNotFoundError';
      throw notFound;
    }

    const [match] = await tx
      .select()
      .from(liveMatches)
      .where(eq(liveMatches.id, matchId))
      .limit(1);

    if (!match) {
      const notFound = new Error(`Match "${matchId}" not found.`);
      notFound.name = 'MatchNotFoundError';
      throw notFound;
    }

    let [currentInnings] = await tx
      .select()
      .from(innings)
      .where(
        and(
          eq(innings.matchId, match.id),
          eq(innings.inningsNumber, match.currentInnings),
        ),
      )
      .limit(1);

    if (!currentInnings) {
      const now = new Date();
      const [created] = await tx
        .insert(innings)
        .values({
          matchId: match.id,
          inningsNumber: match.currentInnings,
          battingTeam: match.battingTeam,
          bowlingTeam: match.bowlingTeam,
          totalRuns: match.totalRuns,
          totalWickets: match.totalWickets,
          legalBalls: match.totalLegalBalls,
          extras: 0,
          targetRuns: match.targetRuns,
          status: 'IN_PROGRESS',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      currentInnings = created!;
    }

    const outcome = options.forcedOutcome
      ? OUTCOME_BY_KEY[options.forcedOutcome]
      : selectWeightedOutcome(DEFAULT_BALL_PROBABILITIES);

    const wicketType = outcome.isWicket ? pickWicketType() : null;

    const battingPlayers = await tx
      .select()
      .from(players)
      .where(eq(players.team, match.battingTeam))
      .orderBy(asc(players.battingOrder));
    const bowlingPlayers = await tx
      .select()
      .from(players)
      .where(eq(players.team, match.bowlingTeam))
      .orderBy(asc(players.battingOrder));

    const batterRecord =
      battingPlayers.find((p) => p.name === match.striker) ?? battingPlayers[0];
    const bowlerRecord =
      bowlingPlayers.find((p) => p.name === match.currentBowler) ?? bowlingPlayers[0];

    const batsmanName = batterRecord?.name ?? match.striker;
    const bowlerName = bowlerRecord?.name ?? match.currentBowler;

    // Over & ball index computed strictly from legal deliveries prior to this ball.
    const priorLegalBalls = currentInnings.legalBalls;
    const overNumber = Math.floor(priorLegalBalls / 6);
    const ballNumber = (priorLegalBalls % 6) + 1;

    const nextSeq = match.lastSeq + 1;
    const totalRunsOnBall = outcome.runs + outcome.extras;
    const newLegalBalls = outcome.isLegal ? priorLegalBalls + 1 : priorLegalBalls;
    const completedOver = outcome.isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
    const newTotalRuns = currentInnings.totalRuns + totalRunsOnBall;
    const newExtras = currentInnings.extras + outcome.extras;
    const newTotalWickets = outcome.isWicket
      ? currentInnings.totalWickets + 1
      : currentInnings.totalWickets;

    const commentary = buildCommentary({
      bowler: bowlerName,
      batsman: batsmanName,
      outcome: outcome.key,
      runs: outcome.runs,
      extras: outcome.extras,
      wicketType,
    });

    const now = new Date();
    const [ballRow] = await tx
      .insert(liveBalls)
      .values({
        matchId: match.id,
        inningsId: currentInnings.id,
        inningsNumber: currentInnings.inningsNumber,
        seq: nextSeq,
        overNumber,
        ballNumber,
        batsman: batsmanName,
        bowler: bowlerName,
        runs: outcome.runs,
        extras: outcome.extras,
        extraType: outcome.extraType,
        isWicket: outcome.isWicket,
        wicketType,
        isLegal: outcome.isLegal,
        totalRunsOnBall,
        commentary,
        createdAt: now,
      })
      .returning();

    // Update batting stats for striker.
    if (batterRecord) {
      const [existingBat] = await tx
        .select()
        .from(battingStats)
        .where(
          and(
            eq(battingStats.inningsId, currentInnings.id),
            eq(battingStats.playerId, batterRecord.id),
          ),
        )
        .limit(1);

      const addedRuns = outcome.runs;
      const addedBalls = doesBallCountAsBatterFaced(outcome.extraType) ? 1 : 0;
      const addedFours = outcome.runs === 4 ? 1 : 0;
      const addedSixes = outcome.runs === 6 ? 1 : 0;

      const updatedRuns = (existingBat?.runs ?? 0) + addedRuns;
      const updatedBalls = (existingBat?.ballsFaced ?? 0) + addedBalls;
      const updatedFours = (existingBat?.fours ?? 0) + addedFours;
      const updatedSixes = (existingBat?.sixes ?? 0) + addedSixes;
      const updatedOut = (existingBat?.isOut ?? false) || outcome.isWicket;
      const updatedDismissal = outcome.isWicket
        ? buildDismissalText(bowlerName, wicketType ?? 'CAUGHT')
        : (existingBat?.dismissalText ?? null);
      const updatedSR = calculateStrikeRate(updatedRuns, updatedBalls);

      if (existingBat) {
        await tx
          .update(battingStats)
          .set({
            runs: updatedRuns,
            ballsFaced: updatedBalls,
            fours: updatedFours,
            sixes: updatedSixes,
            isOut: updatedOut,
            dismissalText: updatedDismissal,
            strikeRate: updatedSR,
          })
          .where(eq(battingStats.id, existingBat.id));
      } else {
        await tx.insert(battingStats).values({
          matchId: match.id,
          inningsId: currentInnings.id,
          playerId: batterRecord.id,
          playerName: batterRecord.name,
          runs: updatedRuns,
          ballsFaced: updatedBalls,
          fours: updatedFours,
          sixes: updatedSixes,
          isOut: updatedOut,
          dismissalText: updatedDismissal,
          strikeRate: updatedSR,
        });
      }
    }

    // Ensure non-striker has a stats row once the innings begins.
    const nonStrikerRecord = battingPlayers.find((p) => p.name === match.nonStriker);
    if (nonStrikerRecord) {
      await tx
        .insert(battingStats)
        .values({
          matchId: match.id,
          inningsId: currentInnings.id,
          playerId: nonStrikerRecord.id,
          playerName: nonStrikerRecord.name,
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
          isOut: false,
          dismissalText: null,
          strikeRate: 0,
        })
        .onConflictDoNothing();
    }

    // Update bowling stats for current bowler.
    if (bowlerRecord) {
      const [existingBowl] = await tx
        .select()
        .from(bowlingStats)
        .where(
          and(
            eq(bowlingStats.inningsId, currentInnings.id),
            eq(bowlingStats.playerId, bowlerRecord.id),
          ),
        )
        .limit(1);

      const addedLegalBalls = outcome.isLegal ? 1 : 0;
      const addedRunsConceded = calculateBowlerRunsConceded(
        outcome.runs,
        outcome.extras,
        outcome.extraType,
      );
      const addedWickets =
        outcome.isWicket && doesWicketCreditBowler(wicketType) ? 1 : 0;

      const updatedLegalBalls = (existingBowl?.legalBalls ?? 0) + addedLegalBalls;
      const updatedRunsConceded = (existingBowl?.runsConceded ?? 0) + addedRunsConceded;
      const updatedWickets = (existingBowl?.wickets ?? 0) + addedWickets;
      const updatedOvers = formatOvers(updatedLegalBalls);
      const updatedEconomy = calculateEconomy(updatedRunsConceded, updatedLegalBalls);

      if (existingBowl) {
        await tx
          .update(bowlingStats)
          .set({
            legalBalls: updatedLegalBalls,
            overs: updatedOvers,
            runsConceded: updatedRunsConceded,
            wickets: updatedWickets,
            economy: updatedEconomy,
          })
          .where(eq(bowlingStats.id, existingBowl.id));
      } else {
        await tx.insert(bowlingStats).values({
          matchId: match.id,
          inningsId: currentInnings.id,
          playerId: bowlerRecord.id,
          playerName: bowlerRecord.name,
          legalBalls: updatedLegalBalls,
          overs: updatedOvers,
          runsConceded: updatedRunsConceded,
          wickets: updatedWickets,
          economy: updatedEconomy,
        });
      }
    }

    // Calculate next striker, non-striker, and bowler.
    let nextStriker = match.striker;
    let nextNonStriker = match.nonStriker;
    let nextBowler = match.currentBowler;

    if (outcome.isWicket && newTotalWickets < 10) {
      const nextBatterIdx = Math.min(battingPlayers.length - 1, newTotalWickets + 1);
      const incomingBatter = battingPlayers[nextBatterIdx];
      if (incomingBatter) {
        nextStriker = incomingBatter.name;
        await tx
          .insert(battingStats)
          .values({
            matchId: match.id,
            inningsId: currentInnings.id,
            playerId: incomingBatter.id,
            playerName: incomingBatter.name,
            runs: 0,
            ballsFaced: 0,
            fours: 0,
            sixes: 0,
            isOut: false,
            dismissalText: null,
            strikeRate: 0,
          })
          .onConflictDoNothing();
      }
    }

    const crossingRuns =
      outcome.extraType === 'WIDE'
        ? 0
        : outcome.extraType === 'NO_BALL'
          ? outcome.runs
          : totalRunsOnBall;

    if (shouldRotateStrike({ crossingRuns, completedOver })) {
      const temp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = temp;
    }

    if (completedOver) {
      const bowlerPool = getBowlersForTeam(bowlingPlayers);
      const completedOverIndex = Math.floor(newLegalBalls / 6);
      nextBowler = bowlerPool[completedOverIndex % bowlerPool.length]?.name ?? nextBowler;
    }

    const maxLegalBalls = match.totalOversLimit * 6;
    const chaseComplete =
      currentInnings.targetRuns !== null && newTotalRuns >= currentInnings.targetRuns;
    const inningsComplete =
      newTotalWickets >= 10 || newLegalBalls >= maxLegalBalls || chaseComplete;

    await tx
      .update(innings)
      .set({
        totalRuns: newTotalRuns,
        totalWickets: newTotalWickets,
        legalBalls: newLegalBalls,
        extras: newExtras,
        status: inningsComplete ? 'COMPLETED' : 'IN_PROGRESS',
        updatedAt: now,
      })
      .where(eq(innings.id, currentInnings.id));

    if (completedOver || inningsComplete) {
      await settleOverPredictionsInTx(tx, {
        matchId: match.id,
        inningsId: currentInnings.id,
        inningsNumber: currentInnings.inningsNumber,
        overNumber,
      });
    }

    if (inningsComplete) {
      // Continuously roll into the next innings / cycle without ever deleting history.
      const nextInningsNumber = currentInnings.inningsNumber + 1;
      const isNewCycle = currentInnings.inningsNumber % 2 === 0;
      const nextBattingTeam = currentInnings.bowlingTeam;
      const nextBowlingTeam = currentInnings.battingTeam;
      const nextCycleNumber = isNewCycle ? match.cycleNumber + 1 : match.cycleNumber;
      const nextTargetRuns = isNewCycle ? null : newTotalRuns + 1;

      const nextBattingPlayers = await tx
        .select()
        .from(players)
        .where(eq(players.team, nextBattingTeam))
        .orderBy(asc(players.battingOrder));
      const nextBowlingPlayers = await tx
        .select()
        .from(players)
        .where(eq(players.team, nextBowlingTeam))
        .orderBy(asc(players.battingOrder));

      const nextBowlerPool = getBowlersForTeam(nextBowlingPlayers);

      await tx.insert(innings).values({
        matchId: match.id,
        inningsNumber: nextInningsNumber,
        battingTeam: nextBattingTeam,
        bowlingTeam: nextBowlingTeam,
        totalRuns: 0,
        totalWickets: 0,
        legalBalls: 0,
        extras: 0,
        targetRuns: nextTargetRuns,
        status: 'IN_PROGRESS',
        createdAt: now,
        updatedAt: now,
      });

      await tx
        .update(liveMatches)
        .set({
          status: 'LIVE',
          currentInnings: nextInningsNumber,
          battingTeam: nextBattingTeam,
          bowlingTeam: nextBowlingTeam,
          totalRuns: 0,
          totalWickets: 0,
          totalLegalBalls: 0,
          striker: nextBattingPlayers[0]?.name ?? 'Opener 1',
          nonStriker: nextBattingPlayers[1]?.name ?? 'Opener 2',
          currentBowler: nextBowlerPool[0]?.name ?? 'Bowler 1',
          lastSeq: nextSeq,
          cycleNumber: nextCycleNumber,
          targetRuns: nextTargetRuns,
          updatedAt: now,
        })
        .where(eq(liveMatches.id, match.id));
    } else {
      await tx
        .update(liveMatches)
        .set({
          status: match.simulatorPaused ? 'PAUSED' : 'LIVE',
          totalRuns: newTotalRuns,
          totalWickets: newTotalWickets,
          totalLegalBalls: newLegalBalls,
          striker: nextStriker,
          nonStriker: nextNonStriker,
          currentBowler: nextBowler,
          lastSeq: nextSeq,
          updatedAt: now,
        })
        .where(eq(liveMatches.id, match.id));
    }

    return ballRow!;
  });

  const persistedAt = Date.now();
  const ballDto = mapBallToDTO(insertedBall);
  const scoreboard = await buildScoreboardSnapshot(matchId);
  if (!scoreboard) {
    throw new Error(`Failed to compute scoreboard for match "${matchId}".`);
  }

  emitBallEvent({ matchId, ball: ballDto, scoreboard, persistedAt });
  return { ball: ballDto, scoreboard };
}

export async function setMatchSimulatorPaused(
  matchId: string,
  paused: boolean,
): Promise<ScoreboardDTO> {
  const [updated] = await db
    .update(liveMatches)
    .set({
      simulatorPaused: paused,
      status: paused ? 'PAUSED' : 'LIVE',
      updatedAt: new Date(),
    })
    .where(eq(liveMatches.id, matchId))
    .returning({ id: liveMatches.id });

  if (!updated) {
    const notFound = new Error(`Match "${matchId}" not found.`);
    notFound.name = 'MatchNotFoundError';
    throw notFound;
  }

  const scoreboard = await buildScoreboardSnapshot(matchId);
  if (!scoreboard) {
    throw new Error(`Failed to compute scoreboard for match "${matchId}".`);
  }
  return scoreboard;
}

interface SimulatorHandle {
  timer: ReturnType<typeof setInterval>;
  inFlight: boolean;
  intervalMs: number;
}

declare global {
  var _krikbuzzDemoSimulator: SimulatorHandle | undefined;
}

export async function startDemoSimulator(
  intervalMs: number = DEMO_INTERVAL_MS,
): Promise<void> {
  await ensureDemoMatchExists();

  // Prevent duplicate simulator timers in the same process.
  if (global._krikbuzzDemoSimulator) {
    return;
  }

  const handle: SimulatorHandle = {
    timer: setInterval(() => {
      void runDemoTick();
    }, intervalMs),
    inFlight: false,
    intervalMs,
  };

  if (typeof handle.timer.unref === 'function') {
    handle.timer.unref();
  }

  global._krikbuzzDemoSimulator = handle;
  console.log(`Always-live demo match simulator started (matchId="${DEMO_MATCH_ID}", interval=${intervalMs}ms).`);

  // Fire an immediate first tick only if the match has no deliveries yet.
  const [demo] = await db
    .select({ lastSeq: liveMatches.lastSeq, simulatorPaused: liveMatches.simulatorPaused })
    .from(liveMatches)
    .where(eq(liveMatches.id, DEMO_MATCH_ID))
    .limit(1);

  if (demo && demo.lastSeq === 0 && !demo.simulatorPaused) {
    void runDemoTick();
  }
}

async function runDemoTick(): Promise<void> {
  const handle = global._krikbuzzDemoSimulator;
  if (!handle || handle.inFlight) {
    return;
  }

  handle.inFlight = true;
  try {
    const [demo] = await db
      .select({ simulatorPaused: liveMatches.simulatorPaused })
      .from(liveMatches)
      .where(eq(liveMatches.id, DEMO_MATCH_ID))
      .limit(1);

    if (!demo || demo.simulatorPaused) {
      return;
    }

    await simulateNextBall(DEMO_MATCH_ID);
  } catch (error) {
    console.error('Demo simulator tick failed:', error);
  } finally {
    handle.inFlight = false;
  }
}

export function stopDemoSimulator(): void {
  if (global._krikbuzzDemoSimulator) {
    clearInterval(global._krikbuzzDemoSimulator.timer);
    global._krikbuzzDemoSimulator = undefined;
  }
}

export function getDemoSimulatorStatus(): {
  running: boolean;
  intervalMs: number | null;
} {
  return {
    running: Boolean(global._krikbuzzDemoSimulator),
    intervalMs: global._krikbuzzDemoSimulator?.intervalMs ?? null,
  };
}
