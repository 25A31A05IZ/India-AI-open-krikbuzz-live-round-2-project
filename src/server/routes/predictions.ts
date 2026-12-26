import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import type { PredictionBucket } from '../../shared/predictionTypes.ts';
import { validateBody } from '../middleware/validate.ts';
import {
  getMatchLeaderboard,
  getUserPredictionsForMatch,
  PredictionError,
  submitPrediction,
} from '../services/predictions.ts';

export const predictionsRouter = Router();

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function validateMatchIdParam(req: Request, res: Response, next: () => void): void {
  const raw = req.params['id'];
  if (!raw || !MATCH_ID_PATTERN.test(raw)) {
    res.status(400).json({ error: 'Invalid match id parameter.' });
    return;
  }
  next();
}

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(100),
  over: z.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

predictionsRouter.post(
  '/matches/:id/predictions',
  validateMatchIdParam,
  requireAuth,
  validateBody(predictionSchema),
  async (req: AuthRequest, res: Response, next) => {
    try {
      const userId = req.authUser?.id;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized: Authentication required.' });
        return;
      }

      const body = req.body as z.infer<typeof predictionSchema>;
      const prediction = await submitPrediction({
        matchId: req.params['id']!,
        userId,
        inningsNumber: body.innings,
        over: body.over,
        bucket: body.bucket as PredictionBucket,
      });

      res.status(201).json({ prediction });
    } catch (error) {
      if (error instanceof PredictionError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      next(error);
    }
  },
);

predictionsRouter.get(
  '/matches/:id/predictions/me',
  validateMatchIdParam,
  requireAuth,
  async (req: AuthRequest, res: Response, next) => {
    try {
      const userId = req.authUser?.id;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized: Authentication required.' });
        return;
      }

      const result = await getUserPredictionsForMatch(req.params['id']!, userId);
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof PredictionError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      next(error);
    }
  },
);

predictionsRouter.get(
  '/matches/:id/leaderboard',
  validateMatchIdParam,
  async (req: Request, res: Response, next) => {
    try {
      const result = await getMatchLeaderboard(req.params['id']!);
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof PredictionError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
        });
        return;
      }
      next(error);
    }
  },
);
