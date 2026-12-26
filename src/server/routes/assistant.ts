import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { GeminiServiceError } from '../services/gemini.ts';
import { answerMatchQuestion, MatchNotFoundError } from '../services/matchAssistant.ts';

export const assistantRouter = Router();

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

const askRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'match_ask',
  message: 'Too many Match Assistant questions. Please wait before asking again.',
});

const historyItemSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(1000),
});

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Please enter a slightly longer question.')
    .max(500, 'Question must be 500 characters or fewer.'),
  history: z.array(historyItemSchema).max(6).optional(),
  lastSeq: z.number().int().min(0).optional(),
});

function validateMatchIdParam(req: Request, res: Response, next: () => void): void {
  const raw = req.params['id'];
  if (!raw || !MATCH_ID_PATTERN.test(raw)) {
    res.status(400).json({ error: 'Invalid match id parameter.' });
    return;
  }
  next();
}

assistantRouter.post(
  '/matches/:id/ask',
  validateMatchIdParam,
  requireAuth,
  askRateLimiter,
  validateBody(askSchema),
  async (req: Request, res: Response, next) => {
    try {
      const matchId = req.params['id']!;
      const body = req.body as z.infer<typeof askSchema>;

      const result = await answerMatchQuestion({
        matchId,
        question: body.question,
        history: body.history,
      });

      res.status(200).json({
        answer: result.answer,
        matchId: result.matchId,
        lastSeq: result.lastSeq,
        contextSeqs: result.contextSeqs,
      });
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      if (error instanceof GeminiServiceError) {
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
