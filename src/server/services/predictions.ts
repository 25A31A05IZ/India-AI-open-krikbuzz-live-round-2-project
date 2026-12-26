import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  innings,
  liveBalls,
  liveMatches,
  livePredictions,
  users,
} from '../../db/schema.ts';
import {
  classifyRunsBucket,
  formatBucketLabel,
  type LeaderboardEntryDTO,
  type LeaderboardResponseDTO,
  type MyPredictionsResponseDTO,
  type PredictionBucket,
  type PredictionDTO,
} from '../../shared/predictionTypes.ts';
import { getPredictionScoringConfig } from './predictionsConfig.ts';

export class PredictionError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'PredictionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

type DbOrTx = Pick<typeof db, 'select' | 'insert' | 'update' | 'execute'>;

function mapPredictionRow(row: typeof livePredictions.$inferSelect): PredictionDTO {
  const bucket = row.bucket as PredictionBucket;
  const actualBucket = (row.actualBucket as PredictionBucket | null) ?? null;
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    innings: row.innings,
    over: row.over,
    bucket,
    bucketLabel: formatBucketLabel(bucket),
    actualRuns: row.actualRuns,
    actualBucket,
    isCorrect: row.isCorrect,
    pointsAwarded: row.pointsAwarded,
    settled: row.settled,
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Computes total runs scored in a target 0-indexed over purely from persisted
 * ball records (including bat runs and all extras: wides, no-balls, byes, leg-byes).
 */
export async function calculateOverRunsFromDb(
  executor: DbOrTx,
  params: { matchId: string; inningsId: string; overNumber: number },
): Promise<{ totalRuns: number; legalBalls: number; totalBalls: number }> {
  const rows = await executor
    .select({
      totalRunsOnBall: liveBalls.totalRunsOnBall,
      isLegal: liveBalls.isLegal,
    })
    .from(liveBalls)
    .where(
      and(
        eq(liveBalls.matchId, params.matchId),
        eq(liveBalls.inningsId, params.inningsId),
        eq(liveBalls.overNumber, params.overNumber),
      ),
    );

  let totalRuns = 0;
  let legalBalls = 0;
  for (const row of rows) {
    totalRuns += row.totalRunsOnBall;
    if (row.isLegal) legalBalls += 1;
  }

  return { totalRuns, legalBalls, totalBalls: rows.length };
}

/**
 * Settles all pending predictions for a completed over using persisted live_balls.
 * Safe to invoke inside the same DB transaction as the completing delivery.
 */
export async function settleOverPredictionsInTx(
  executor: DbOrTx,
  params: {
    matchId: string;
    inningsId: string;
    inningsNumber: number;
    overNumber: number; // 0-indexed (live_balls.over_number)
  },
): Promise<{ settledCount: number; actualRuns: number; actualBucket: PredictionBucket }> {
  const displayOver = params.overNumber + 1;
  const stats = await calculateOverRunsFromDb(executor, {
    matchId: params.matchId,
    inningsId: params.inningsId,
    overNumber: params.overNumber,
  });

  const actualRuns = stats.totalRuns;
  const actualBucket = classifyRunsBucket(actualRuns);

  const pending = await executor
    .select()
    .from(livePredictions)
    .where(
      and(
        eq(livePredictions.matchId, params.matchId),
        eq(livePredictions.innings, params.inningsNumber),
        eq(livePredictions.over, displayOver),
        eq(livePredictions.settled, false),
      ),
    );

  if (pending.length === 0) {
    return { settledCount: 0, actualRuns, actualBucket };
  }

  const scoring = getPredictionScoringConfig();
  const now = new Date();
  let settledCount = 0;

  for (const prediction of pending) {
    const isCorrect = prediction.bucket === actualBucket;
    const pointsAwarded = isCorrect ? scoring.correctPoints : scoring.incorrectPoints;

    await executor
      .update(livePredictions)
      .set({
        actualRuns,
        actualBucket,
        isCorrect,
        pointsAwarded,
        settled: true,
        settledAt: now,
      })
      .where(eq(livePredictions.id, prediction.id));
    settledCount += 1;
  }

  return { settledCount, actualRuns, actualBucket };
}

export async function submitPrediction(params: {
  matchId: string;
  userId: string;
  inningsNumber: number;
  over: number; // 1-indexed target over
  bucket: PredictionBucket;
}): Promise<PredictionDTO> {
  return db.transaction(async (tx) => {
    // Lock match row to prevent racing with a delivery starting the target over.
    const lockResult = await tx.execute(
      sql`SELECT id FROM live_matches WHERE id = ${params.matchId} FOR UPDATE`,
    );
    if (!lockResult.rows || lockResult.rows.length === 0) {
      throw new PredictionError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" not found.`);
    }

    const [match] = await tx
      .select()
      .from(liveMatches)
      .where(eq(liveMatches.id, params.matchId))
      .limit(1);

    if (!match) {
      throw new PredictionError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" not found.`);
    }

    // Re-check user role in PostgreSQL: strictly allow only FAN accounts to submit predictions.
    const [dbUser] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1);

    if (!dbUser) {
      throw new PredictionError(401, 'UNAUTHORIZED', 'Account no longer exists.');
    }
    if (dbUser.role !== 'FAN') {
      throw new PredictionError(
        403,
        'FAN_ROLE_REQUIRED',
        'Forbidden: Only FAN accounts can submit predictions.',
      );
    }

    if (params.over < 1 || params.over > match.totalOversLimit) {
      throw new PredictionError(
        400,
        'INVALID_OVER',
        `Over must be between 1 and ${match.totalOversLimit} for this match.`,
      );
    }

    // Reject predictions for completed innings.
    if (params.inningsNumber < match.currentInnings) {
      throw new PredictionError(
        409,
        'PREDICTION_LOCKED',
        `Predictions for innings ${params.inningsNumber} are locked because that innings has ended.`,
      );
    }

    // If predicting for the active innings, lock as soon as ANY ball (including illegal extra) starts the target over.
    if (params.inningsNumber === match.currentInnings) {
      const targetOverIndex = params.over - 1;
      const [currentInningsRow] = await tx
        .select()
        .from(innings)
        .where(
          and(
            eq(innings.matchId, match.id),
            eq(innings.inningsNumber, match.currentInnings),
          ),
        )
        .limit(1);

      const completedOvers = Math.floor((currentInningsRow?.legalBalls ?? match.totalLegalBalls) / 6);
      if (targetOverIndex < completedOvers) {
        throw new PredictionError(
          409,
          'PREDICTION_LOCKED',
          `Predictions for over ${params.over} are locked because it has already completed.`,
        );
      }

      if (currentInningsRow) {
        const [startedBall] = await tx
          .select({ seq: liveBalls.seq })
          .from(liveBalls)
          .where(
            and(
              eq(liveBalls.matchId, match.id),
              eq(liveBalls.inningsId, currentInningsRow.id),
              eq(liveBalls.overNumber, targetOverIndex),
            ),
          )
          .limit(1);

        if (startedBall) {
          throw new PredictionError(
            409,
            'PREDICTION_LOCKED',
            `Predictions for over ${params.over} are locked because deliveries have already started.`,
          );
        }
      }
    }

    try {
      const [inserted] = await tx
        .insert(livePredictions)
        .values({
          matchId: match.id,
          userId: params.userId,
          innings: params.inningsNumber,
          over: params.over,
          bucket: params.bucket,
          settled: false,
          createdAt: new Date(),
        })
        .returning();

      return mapPredictionRow(inserted!);
    } catch (error) {
      const pgCode =
        typeof error === 'object' && error !== null
          ? (error as { code?: string; cause?: { code?: string } }).code ??
            (error as { cause?: { code?: string } }).cause?.code
          : undefined;
      if (pgCode === '23505') {
        throw new PredictionError(
          409,
          'DUPLICATE_PREDICTION',
          `You have already submitted a prediction for innings ${params.inningsNumber}, over ${params.over}.`,
        );
      }
      throw error;
    }
  });
}

export async function getUserPredictionsForMatch(
  matchId: string,
  userId: string,
): Promise<MyPredictionsResponseDTO> {
  const [match] = await db
    .select()
    .from(liveMatches)
    .where(eq(liveMatches.id, matchId))
    .limit(1);

  if (!match) {
    throw new PredictionError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found.`);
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

  const legalBalls = currentInningsRow?.legalBalls ?? match.totalLegalBalls;
  const currentOverIndex = Math.floor(legalBalls / 6);
  const currentOver = currentOverIndex + 1;

  // Check if any ball (including wide/no-ball) has been bowled in currentOverIndex.
  let currentOverStarted = false;
  if (currentInningsRow) {
    const [ballInCurrentOver] = await db
      .select({ seq: liveBalls.seq })
      .from(liveBalls)
      .where(
        and(
          eq(liveBalls.matchId, match.id),
          eq(liveBalls.inningsId, currentInningsRow.id),
          eq(liveBalls.overNumber, currentOverIndex),
        ),
      )
      .limit(1);
    currentOverStarted = Boolean(ballInCurrentOver);
  }

  // Next open over is the current over only if zero deliveries have started in it; otherwise the next over.
  const nextOpenOver = currentOverStarted
    ? Math.min(match.totalOversLimit, currentOver + 1)
    : Math.min(match.totalOversLimit, currentOver);

  const targetOverLocked = currentOverStarted && currentOver >= match.totalOversLimit;

  const rows = await db
    .select()
    .from(livePredictions)
    .where(
      and(
        eq(livePredictions.matchId, match.id),
        eq(livePredictions.userId, userId),
      ),
    )
    .orderBy(desc(livePredictions.innings), desc(livePredictions.over), desc(livePredictions.createdAt));

  return {
    matchId: match.id,
    currentInnings: match.currentInnings,
    currentOver,
    nextOpenOver,
    totalOversLimit: match.totalOversLimit,
    targetOverLocked,
    scoringConfig: getPredictionScoringConfig(),
    predictions: rows.map(mapPredictionRow),
  };
}

export async function getMatchLeaderboard(matchId: string): Promise<LeaderboardResponseDTO> {
  const [match] = await db
    .select({ id: liveMatches.id })
    .from(liveMatches)
    .where(eq(liveMatches.id, matchId))
    .limit(1);

  if (!match) {
    throw new PredictionError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found.`);
  }

  const rows = await db
    .select({
      userId: livePredictions.userId,
      name: users.name,
      settled: livePredictions.settled,
      isCorrect: livePredictions.isCorrect,
      pointsAwarded: livePredictions.pointsAwarded,
      settledAt: livePredictions.settledAt,
    })
    .from(livePredictions)
    .innerJoin(users, eq(users.id, livePredictions.userId))
    .where(eq(livePredictions.matchId, matchId))
    .orderBy(asc(users.name));

  const aggregated = new Map<
    string,
    {
      userId: string;
      name: string;
      totalPoints: number;
      correctPredictions: number;
      settledPredictions: number;
      pendingPredictions: number;
      lastSettledAt: Date | null;
    }
  >();

  for (const row of rows) {
    let entry = aggregated.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        name: row.name,
        totalPoints: 0,
        correctPredictions: 0,
        settledPredictions: 0,
        pendingPredictions: 0,
        lastSettledAt: null,
      };
      aggregated.set(row.userId, entry);
    }

    if (row.settled) {
      entry.settledPredictions += 1;
      entry.totalPoints += row.pointsAwarded ?? 0;
      if (row.isCorrect) entry.correctPredictions += 1;
      if (row.settledAt && (!entry.lastSettledAt || row.settledAt > entry.lastSettledAt)) {
        entry.lastSettledAt = row.settledAt;
      }
    } else {
      entry.pendingPredictions += 1;
    }
  }

  const sorted = [...aggregated.values()].sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.correctPredictions !== a.correctPredictions) {
      return b.correctPredictions - a.correctPredictions;
    }
    if (b.settledPredictions !== a.settledPredictions) {
      return b.settledPredictions - a.settledPredictions;
    }
    return a.name.localeCompare(b.name);
  });

  // Assign standard competition ranks (1, 1, 3 on exact totalPoints ties).
  const leaderboard: LeaderboardEntryDTO[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const item = sorted[i]!;
    const prev = i > 0 ? leaderboard[i - 1]! : null;
    const rank = prev && prev.totalPoints === item.totalPoints ? prev.rank : i + 1;
    const accuracyPct =
      item.settledPredictions > 0
        ? Math.round((item.correctPredictions / item.settledPredictions) * 1000) / 10
        : 0;

    leaderboard.push({
      rank,
      userId: item.userId,
      name: item.name,
      totalPoints: item.totalPoints,
      correctPredictions: item.correctPredictions,
      settledPredictions: item.settledPredictions,
      pendingPredictions: item.pendingPredictions,
      accuracyPct,
      lastSettledAt: item.lastSettledAt ? item.lastSettledAt.toISOString() : null,
    });
  }

  return {
    matchId,
    scoringConfig: getPredictionScoringConfig(),
    leaderboard,
  };
}
