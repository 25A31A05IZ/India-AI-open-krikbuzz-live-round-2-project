import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../../middleware/auth.ts';
import type { BallOutcomeKey } from '../../shared/matchTypes.ts';
import { validateBody } from '../middleware/validate.ts';
import { getBallsSince, getMatchesWithScoreboards } from '../services/scoreboard.ts';
import { setMatchSimulatorPaused, simulateNextBall } from '../services/simulator.ts';

export const matchesRouter = Router();

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

const VALID_OUTCOMES = [
  'DOT',
  'SINGLE',
  'DOUBLE',
  'THREE',
  'FOUR',
  'SIX',
  'WICKET',
  'WIDE',
  'NO_BALL',
  'BYE',
  'LEG_BYE',
] as const;

const simulateSchema = z
  .object({
    action: z.enum(['ball', 'burst', 'pause', 'resume']).default('ball'),
    count: z.number().int().min(1).max(20).optional(),
    outcome: z.enum(VALID_OUTCOMES).optional(),
  })
  .optional()
  .default({ action: 'ball' });

function parseMatchId(raw: string | undefined): string | null {
  if (!raw || !MATCH_ID_PATTERN.test(raw)) return null;
  return raw;
}

matchesRouter.get('/matches', async (_req, res, next) => {
  try {
    const matches = await getMatchesWithScoreboards();
    res.status(200).json({ matches });
  } catch (error) {
    next(error);
  }
});

matchesRouter.get('/matches/:id/balls', async (req, res, next) => {
  try {
    const matchId = parseMatchId(req.params['id']);
    if (!matchId) {
      res.status(400).json({ error: 'Invalid match id parameter.' });
      return;
    }

    const rawSince = req.query['since'];
    const since =
      typeof rawSince === 'string' && /^\d+$/.test(rawSince)
        ? Number.parseInt(rawSince, 10)
        : 0;

    if (typeof rawSince === 'string' && !/^\d+$/.test(rawSince)) {
      res.status(400).json({ error: 'Invalid since query parameter. Must be a non-negative integer.' });
      return;
    }

    const rawLimit = req.query['limit'];
    let limit = 200;
    if (typeof rawLimit === 'string') {
      if (!/^\d+$/.test(rawLimit)) {
        res.status(400).json({ error: 'Invalid limit query parameter.' });
        return;
      }
      limit = Math.min(500, Math.max(1, Number.parseInt(rawLimit, 10)));
    }

    const balls = await getBallsSince({ matchId, since, limit });
    if (balls === null) {
      res.status(404).json({ error: `Match "${matchId}" not found.` });
      return;
    }

    res.status(200).json({ balls });
  } catch (error) {
    next(error);
  }
});

matchesRouter.post(
  '/matches/:id/simulate',
  requireAuth,
  requireAdmin,
  validateBody(simulateSchema),
  async (req, res, next) => {
    try {
      const matchId = parseMatchId(req.params['id']);
      if (!matchId) {
        res.status(400).json({ error: 'Invalid match id parameter.' });
        return;
      }

      const body = req.body as z.infer<typeof simulateSchema>;
      const action = body?.action ?? 'ball';

      if (action === 'pause') {
        const scoreboard = await setMatchSimulatorPaused(matchId, true);
        res.status(200).json({ status: 'paused', scoreboard });
        return;
      }

      if (action === 'resume') {
        const scoreboard = await setMatchSimulatorPaused(matchId, false);
        res.status(200).json({ status: 'resumed', scoreboard });
        return;
      }

      if (action === 'burst') {
        const count = body?.count ?? 6;
        const results = [];
        let latestScoreboard = null;
        for (let i = 0; i < count; i += 1) {
          const step = await simulateNextBall(matchId, {
            forcedOutcome: body?.outcome as BallOutcomeKey | undefined,
          });
          results.push(step.ball);
          latestScoreboard = step.scoreboard;
        }
        res.status(200).json({
          status: 'simulated',
          ball: results[results.length - 1],
          balls: results,
          scoreboard: latestScoreboard,
        });
        return;
      }

      const result = await simulateNextBall(matchId, {
        forcedOutcome: body?.outcome as BallOutcomeKey | undefined,
      });

      res.status(200).json({
        status: 'simulated',
        ball: result.ball,
        scoreboard: result.scoreboard,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'MatchNotFoundError') {
        res.status(404).json({ error: error.message });
        return;
      }
      next(error);
    }
  },
);
