import type { NextFunction, Response } from 'express';
import type { AuthRequest } from '../../middleware/auth.ts';

interface WindowBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyPrefix?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, WindowBucket>();
  const message =
    options.message ?? 'Too many requests. Please wait a moment before trying again.';
  const prefix = options.keyPrefix ?? 'rl';

  // Periodically prune expired buckets to avoid unbounded memory growth.
  const pruneTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(options.windowMs, 30000));

  if (typeof pruneTimer.unref === 'function') {
    pruneTimer.unref();
  }

  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const subject = req.authUser?.id ?? req.ip ?? 'anonymous';
    const key = `${prefix}:${subject}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(options.maxRequests));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > options.maxRequests) {
      res.setHeader('Retry-After', String(resetSeconds));
      res.status(429).json({
        error: message,
        code: 'RATE_LIMITED',
        retryAfterSeconds: resetSeconds,
      });
      return;
    }

    next();
  };
}
