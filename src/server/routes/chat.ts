import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { createRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import { broadcastChatMessage } from '../realtime/wsServer.ts';
import {
  ChatServiceError,
  getMatchChatHistory,
  MAX_CHAT_MESSAGE_LENGTH,
  postModeratedChatMessage,
} from '../services/chat.ts';
import { ModerationError } from '../services/moderation.ts';

export const chatRouter = Router();

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

// Strict per-user limit: 5 chat messages per 10 seconds.
const chatRateLimiter = createRateLimiter({
  windowMs: 10 * 1000,
  maxRequests: 5,
  keyPrefix: 'fan_chat',
  message: 'Rate limit exceeded: You can send at most 5 messages every 10 seconds.',
});

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty.')
    .max(
      MAX_CHAT_MESSAGE_LENGTH,
      `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer.`,
    ),
});

function validateMatchIdParam(req: Request, res: Response, next: () => void): void {
  const raw = req.params['id'];
  if (!raw || !MATCH_ID_PATTERN.test(raw)) {
    res.status(400).json({ error: 'Invalid match id parameter.' });
    return;
  }
  next();
}

chatRouter.get(
  '/matches/:id/chat',
  validateMatchIdParam,
  async (req: Request, res: Response, next) => {
    try {
      const rawLimit = req.query['limit'];
      const limit =
        typeof rawLimit === 'string' && /^\d+$/.test(rawLimit)
          ? Number.parseInt(rawLimit, 10)
          : undefined;

      const history = await getMatchChatHistory(req.params['id']!, limit);
      res.status(200).json(history);
    } catch (error) {
      if (error instanceof ChatServiceError) {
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

chatRouter.post(
  '/matches/:id/chat',
  validateMatchIdParam,
  requireAuth,
  chatRateLimiter,
  validateBody(chatBodySchema),
  async (req: AuthRequest, res: Response, next) => {
    try {
      const userId = req.authUser?.id;
      if (!userId) {
        res.status(401).json({ error: 'Unauthorized: Authentication required.' });
        return;
      }

      const body = req.body as z.infer<typeof chatBodySchema>;
      const message = await postModeratedChatMessage(
        {
          matchId: req.params['id']!,
          userId,
          rawText: body.text,
        },
        {
          broadcast: (msg) => {
            broadcastChatMessage(msg);
          },
        },
      );

      res.status(201).json({ message });
    } catch (error) {
      if (error instanceof ModerationError) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code,
          ...(error.category ? { category: error.category } : {}),
        });
        return;
      }
      if (error instanceof ChatServiceError) {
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
