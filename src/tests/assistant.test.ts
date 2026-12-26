import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { liveMatches } from '../db/schema.ts';
import { deleteUserById } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import { getJwtSecret } from '../server/services/auth.ts';
import { GeminiServiceError } from '../server/services/gemini.ts';
import {
  answerMatchQuestion,
  buildAssistantPrompts,
  buildMatchAssistantContext,
  MatchNotFoundError,
  UNAVAILABLE_INFO_MESSAGE,
} from '../server/services/matchAssistant.ts';
import { ensureMatchExists, simulateNextBall } from '../server/services/simulator.ts';

const suffix = crypto.randomBytes(5).toString('hex');
const matchWithBalls = `test-ai-${suffix}`;
const emptyMatchId = `test-ai-empty-${suffix}`;
const fanEmail = `ai.fan.${suffix}@example.test`;
const fanPassword = `AiFanPass!${suffix}`;

const app = createApiApp(['http://localhost:3000']);
let fanUserId = '';
let fanToken = '';

beforeAll(async () => {
  getJwtSecret();
  await ensureMatchExists({
    matchId: matchWithBalls,
    name: 'AI Test Match — Grounded T20',
    totalOversLimit: 20,
  });
  await ensureMatchExists({
    matchId: emptyMatchId,
    name: 'AI Empty Test Match',
    totalOversLimit: 20,
  });

  // Simulate Over 1 (6 legal balls = 4 + 1 + 0 + 6 + 2 + 1 = 14 runs, 1 wicket on ball 3? Let's make ball 3 WICKET, ball 4 SIX, ball 5 DOUBLE, ball 6 SINGLE => 14/1 in 1.0 ov)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'FOUR' }); // seq 1 (0.1)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'SINGLE' }); // seq 2 (0.2)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'WICKET' }); // seq 3 (0.3)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'SIX' }); // seq 4 (0.4)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'DOUBLE' }); // seq 5 (0.5)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'SINGLE' }); // seq 6 (0.6) -> Over 1 complete: 14/1
  // Over 2 (2 balls): WIDE (1 extra, illegal) + FOUR (4) => 19/1 in 1.1 ov
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'WIDE' }); // seq 7 (1.1 wd)
  await simulateNextBall(matchWithBalls, { forcedOutcome: 'FOUR' }); // seq 8 (1.1)

  const signupRes = await request(app).post('/api/auth/signup').send({
    name: 'AI Test Fan',
    email: fanEmail,
    password: fanPassword,
  });
  expect(signupRes.status).toBe(201);
  fanUserId = signupRes.body.user.id;
  fanToken = signupRes.body.token;
});

afterAll(async () => {
  await db.delete(liveMatches).where(eq(liveMatches.id, matchWithBalls));
  await db.delete(liveMatches).where(eq(liveMatches.id, emptyMatchId));
  if (fanUserId) {
    await deleteUserById(fanUserId);
  }
});

describe('Match Assistant API & Grounded Context', () => {
  it('1. rejects unauthenticated requests with 401', async () => {
    const res = await request(app)
      .post(`/api/matches/${matchWithBalls}/ask`)
      .send({ question: 'Who is the current top scorer?' });
    expect(res.status).toBe(401);
  });

  it('2. rejects invalid match IDs (400), unknown matches (404), and short questions (400)', async () => {
    const badId = await request(app)
      .post('/api/matches/bad$match!id/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'Who is the top scorer?' });
    expect(badId.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/nonexistent-match-id-999/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'Who is the top scorer?' });
    expect(missingMatch.status).toBe(404);

    const emptyQ = await request(app)
      .post(`/api/matches/${matchWithBalls}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'a' });
    expect(emptyQ.status).toBe(400);
  });

  it('3. computes exact statistics from PostgreSQL records (score, wickets, RR, previous over, last 6 balls, top scorer)', async () => {
    const ctx = await buildMatchAssistantContext(matchWithBalls);
    expect(ctx.matchId).toBe(matchWithBalls);
    expect(ctx.totalRuns).toBe(19);
    expect(ctx.totalWickets).toBe(1);
    expect(ctx.totalLegalBalls).toBe(7);
    expect(ctx.overs).toBe('1.1');
    expect(ctx.score).toBe('19/1');
    expect(ctx.lastSeq).toBe(8);
    expect(ctx.runRate).toBe(16.29); // 19 / (7/6) = 16.2857 -> 16.29

    // Previous completed over (Over 1 = seq 1..6): 4 + 1 + 0 + 6 + 2 + 1 = 14 runs, 1 wicket
    expect(ctx.previousOver).not.toBeNull();
    expect(ctx.previousOver?.overNumber).toBe(1);
    expect(ctx.previousOver?.totalRuns).toBe(14);
    expect(ctx.previousOver?.wickets).toBe(1);
    expect(ctx.previousOver?.legalBalls).toBe(6);

    // Last 6 deliveries are seq 3..8
    expect(ctx.lastSixBalls.map((b) => b.seq)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(ctx.topScorer).not.toBeNull();
    expect(ctx.topWicketTaker?.wickets).toBe(1);
    expect(ctx.unavailableFields).toContain('venue');
    expect(ctx.unavailableFields).toContain('weather');
  });

  it('4. marks missing data accurately on a fresh match with zero deliveries', async () => {
    const ctx = await buildMatchAssistantContext(emptyMatchId);
    expect(ctx.totalRuns).toBe(0);
    expect(ctx.lastSeq).toBe(0);
    expect(ctx.topScorer).toBeNull();
    expect(ctx.topWicketTaker).toBeNull();
    expect(ctx.previousOver).toBeNull();
    expect(ctx.lastSixBalls).toEqual([]);
    expect(ctx.unavailableFields).toContain('topScorer');
    expect(ctx.unavailableFields).toContain('previousOver');
    expect(ctx.unavailableFields).toContain('lastSixBalls');

    const { systemInstruction } = buildAssistantPrompts({
      context: ctx,
      question: 'What is the weather at the stadium?',
    });
    expect(systemInstruction).toContain(UNAVAILABLE_INFO_MESSAGE);
  });

  it('5. passes grounded PostgreSQL context to generator and handles missing MatchNotFoundError', async () => {
    let capturedPrompt = '';
    const res = await answerMatchQuestion({
      matchId: matchWithBalls,
      question: 'How many runs were scored in the previous over?',
      generator: async ({ prompt }) => {
        capturedPrompt = prompt;
        return '14 runs were scored in over 1 (seq #1–#6), with 1 wicket.';
      },
    });

    expect(capturedPrompt).toContain(`"matchId": "${matchWithBalls}"`);
    expect(capturedPrompt).toContain('"totalRuns": 14');
    expect(res.matchId).toBe(matchWithBalls);
    expect(res.lastSeq).toBe(8);
    expect(res.contextSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(res.answer).toContain('14 runs');

    await expect(
      answerMatchQuestion({
        matchId: 'does-not-exist-xyz',
        question: 'Who is winning?',
        generator: async () => 'nope',
      }),
    ).rejects.toThrow(MatchNotFoundError);
  });

  it('6. propagates Gemini upstream errors without fabricating fallback answers', async () => {
    await expect(
      answerMatchQuestion({
        matchId: matchWithBalls,
        question: 'Who is the current top scorer?',
        generator: async () => {
          throw new GeminiServiceError(502, 'GEMINI_UPSTREAM_ERROR', 'Upstream AI failure.');
        },
      }),
    ).rejects.toMatchObject({ statusCode: 502, code: 'GEMINI_UPSTREAM_ERROR' });

    await expect(
      answerMatchQuestion({
        matchId: matchWithBalls,
        question: 'Who is the current top scorer?',
        generator: async () => {
          throw new GeminiServiceError(429, 'GEMINI_RATE_LIMITED', 'Rate limited.');
        },
      }),
    ).rejects.toMatchObject({ statusCode: 429, code: 'GEMINI_RATE_LIMITED' });
  });

  it('7. returns grounded answers and unavailable-data refusal from live Gemini API', async () => {
    if (!process.env['GEMINI_API_KEY']?.trim()) {
      console.warn('Skipping live Gemini API test because GEMINI_API_KEY is not set.');
      return;
    }

    const runsRes = await request(app)
      .post(`/api/matches/${matchWithBalls}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'How many runs were scored in the previous over and how many wickets have fallen?' });

    expect(runsRes.status).toBe(200);
    expect(typeof runsRes.body.answer).toBe('string');
    expect(runsRes.body.answer.length).toBeGreaterThan(5);
    expect(runsRes.body.matchId).toBe(matchWithBalls);
    expect(runsRes.body.lastSeq).toBe(8);
    expect(Array.isArray(runsRes.body.contextSeqs)).toBe(true);
    expect(runsRes.body.answer).toMatch(/14/);
    expect(runsRes.body.answer).toMatch(/1|one/i);

    const missingRes = await request(app)
      .post(`/api/matches/${matchWithBalls}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'What is the weather forecast and who won the toss?' });

    expect(missingRes.status).toBe(200);
    expect(missingRes.body.answer).toContain(UNAVAILABLE_INFO_MESSAGE);
  }, 30000);

  it('8. enforces per-user rate limiting (429) and reports missing GEMINI_API_KEY (503)', async () => {
    const { createRateLimiter } = await import('../server/middleware/rateLimit.ts');
    const limiter = createRateLimiter({ windowMs: 60000, maxRequests: 2, keyPrefix: 'test' });
    let nextCount = 0;
    let lastStatus = 0;
    let retryAfter = '';
    const mockRes = () => ({
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k] = v;
        if (k === 'Retry-After') retryAfter = v;
      },
      status(code: number) {
        lastStatus = code;
        return this;
      },
      json() {
        return this;
      },
    });
    const mockReq = { authUser: { id: 'u-rate-test', role: 'FAN' as const }, ip: '127.0.0.1' };
    limiter(mockReq as never, mockRes() as never, () => { nextCount += 1; });
    limiter(mockReq as never, mockRes() as never, () => { nextCount += 1; });
    limiter(mockReq as never, mockRes() as never, () => { nextCount += 1; });
    expect(nextCount).toBe(2);
    expect(lastStatus).toBe(429);
    expect(Number(retryAfter)).toBeGreaterThan(0);

    const savedKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    try {
      const { generateGeminiAnswer } = await import('../server/services/gemini.ts');
      await expect(
        generateGeminiAnswer({ systemInstruction: 'test', prompt: 'hi' }),
      ).rejects.toMatchObject({ statusCode: 503, code: 'GEMINI_MISSING_KEY' });
    } finally {
      if (savedKey !== undefined) {
        process.env['GEMINI_API_KEY'] = savedKey;
      }
    }
  });
});
