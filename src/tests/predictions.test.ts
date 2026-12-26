import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { liveMatches, livePredictions } from '../db/schema.ts';
import { deleteUserById, promoteUserToAdminByEmail } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import { getJwtSecret } from '../server/services/auth.ts';
import { ensureMatchExists, simulateNextBall } from '../server/services/simulator.ts';

const suffix = crypto.randomBytes(5).toString('hex');
const matchId = `test-pred-${suffix}`;
const fanAEmail = `pred.fana.${suffix}@example.test`;
const fanBEmail = `pred.fanb.${suffix}@example.test`;
const adminEmail = `pred.admin.${suffix}@example.test`;
const testPassword = `PredPass!${suffix}`;

const app = createApiApp(['http://localhost:3000']);

let fanAId = '';
let fanAToken = '';
let fanBId = '';
let fanBToken = '';
let adminId = '';
let adminToken = '';

beforeAll(async () => {
  getJwtSecret();

  await ensureMatchExists({
    matchId,
    name: 'Predictions Test Match — T3',
    totalOversLimit: 3,
  });

  // Create Fan A
  const resA = await request(app).post('/api/auth/signup').send({
    name: 'Aarav Fan',
    email: fanAEmail,
    password: testPassword,
  });
  expect(resA.status).toBe(201);
  fanAId = resA.body.user.id;
  fanAToken = resA.body.token;

  // Create Fan B
  const resB = await request(app).post('/api/auth/signup').send({
    name: 'Bhavna Fan',
    email: fanBEmail,
    password: testPassword,
  });
  expect(resB.status).toBe(201);
  fanBId = resB.body.user.id;
  fanBToken = resB.body.token;

  // Create Admin (signup as FAN then promote via server helper, then re-login for ADMIN JWT)
  const adminSignup = await request(app).post('/api/auth/signup').send({
    name: 'Test Admin',
    email: adminEmail,
    password: testPassword,
  });
  expect(adminSignup.status).toBe(201);
  adminId = adminSignup.body.user.id;
  await promoteUserToAdminByEmail(adminEmail);

  const adminLogin = await request(app).post('/api/auth/login').send({
    email: adminEmail,
    password: testPassword,
  });
  expect(adminLogin.status).toBe(200);
  expect(adminLogin.body.user.role).toBe('ADMIN');
  adminToken = adminLogin.body.token;
});

afterAll(async () => {
  await db.delete(livePredictions).where(eq(livePredictions.matchId, matchId));
  await db.delete(liveMatches).where(eq(liveMatches.id, matchId));
  for (const id of [fanAId, fanBId, adminId]) {
    if (id) await deleteUserById(id);
  }
});

describe('Predictions & Leaderboard Module', () => {
  it('1. rejects unauthenticated submissions with 401 and ADMIN submissions with 403', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(unauth.status).toBe(401);

    const adminRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.code).toBe('FAN_ROLE_REQUIRED');

    const unauthMe = await request(app).get(`/api/matches/${matchId}/predictions/me`);
    expect(unauthMe.status).toBe(401);
  });

  it('2. validates match ID, unknown match, bucket options, and over bounds', async () => {
    const badMatch = await request(app)
      .post('/api/matches/bad$id!/predictions')
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(badMatch.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/does-not-exist-pred/predictions')
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(missingMatch.status).toBe(404);

    // Must accept ONLY '0-5', '6-10', '11+'
    const badBucket = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '11-15' });
    expect(badBucket.status).toBe(400);

    const overZero = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(overZero.status).toBe(400);

    const overTooHigh = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 4, bucket: '0-5' });
    expect(overTooHigh.status).toBe(400);
  });

  it('3. accepts valid FAN predictions for Over 1 and rejects duplicates with 409', async () => {
    // Fan A picks '6-10' for Over 1
    const resA = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(resA.status).toBe(201);
    expect(resA.body.prediction.bucket).toBe('6-10');
    expect(resA.body.prediction.bucketLabel).toBe('6–10 runs');
    expect(resA.body.prediction.settled).toBe(false);

    // Duplicate for same match/innings/over/user -> 409 DUPLICATE_PREDICTION
    const dupA = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(dupA.status).toBe(409);
    expect(dupA.body.code).toBe('DUPLICATE_PREDICTION');

    // Also pre-submit Over 2 predictions (both pick '11+' to test tie ranking later)
    const fanAOver2 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanAToken}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(fanAOver2.status).toBe(201);

    const fanBOver2 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanBToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(fanBOver2.status).toBe(201);
  });

  it('4. locks Over 1 as soon as an illegal delivery (WIDE) starts the over', async () => {
    // Bowl a WIDE first (totalRuns=1, legalBalls=0)
    await simulateNextBall(matchId, { forcedOutcome: 'WIDE' });

    // Fan B attempts late prediction for Over 1 -> MUST be rejected with 409 PREDICTION_LOCKED
    const lateRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fanBToken}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(lateRes.status).toBe(409);
    expect(lateRes.body.code).toBe('PREDICTION_LOCKED');

    // Verify /predictions/me advances nextOpenOver to 2
    const meRes = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set('Authorization', `Bearer ${fanBToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.currentOver).toBe(1);
    expect(meRes.body.nextOpenOver).toBe(2);
    expect(meRes.body.scoringConfig.configured).toBe(true);
    expect(meRes.body.scoringConfig.correctPoints).toBe(10);
    expect(meRes.body.scoringConfig.incorrectPoints).toBe(0);
  });

  it('5. settles Over 1 using persisted total runs INCLUDING extras (10 runs -> 6-10 bucket)', async () => {
    // Already bowled WIDE (+1 extra, 0 legal).
    // Next: NO_BALL (1+1=2? Check outcome: in simulator NO_BALL might be 1 extra + 0 or 1 runs).
    // Let's inspect actual total via returned ball events so math is 100% deterministic!
    const b2 = await simulateNextBall(matchId, { forcedOutcome: 'NO_BALL' }); // illegal
    const b3 = await simulateNextBall(matchId, { forcedOutcome: 'FOUR' }); // legal 1
    const b4 = await simulateNextBall(matchId, { forcedOutcome: 'SINGLE' }); // legal 2
    const b5 = await simulateNextBall(matchId, { forcedOutcome: 'DOT' }); // legal 3
    const b6 = await simulateNextBall(matchId, { forcedOutcome: 'DOT' }); // legal 4
    const b7 = await simulateNextBall(matchId, { forcedOutcome: 'DOT' }); // legal 5
    const b8 = await simulateNextBall(matchId, { forcedOutcome: 'SINGLE' }); // legal 6 -> completes Over 1

    const expectedOver1Runs =
      1 +
      b2.ball.totalRunsOnBall +
      b3.ball.totalRunsOnBall +
      b4.ball.totalRunsOnBall +
      b5.ball.totalRunsOnBall +
      b6.ball.totalRunsOnBall +
      b7.ball.totalRunsOnBall +
      b8.ball.totalRunsOnBall;

    // Confirm extras push it into 6-10 (e.g. 1 + 1 + 4 + 1 + 0 + 0 + 0 + 1 = 8 or 9)
    expect(expectedOver1Runs).toBeGreaterThanOrEqual(6);
    expect(expectedOver1Runs).toBeLessThanOrEqual(10);

    const meA = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set('Authorization', `Bearer ${fanAToken}`);
    expect(meA.status).toBe(200);

    const over1Pred = meA.body.predictions.find(
      (p: { innings: number; over: number }) => p.innings === 1 && p.over === 1,
    );
    expect(over1Pred).toBeDefined();
    expect(over1Pred.settled).toBe(true);
    expect(over1Pred.actualRuns).toBe(expectedOver1Runs);
    expect(over1Pred.actualBucket).toBe('6-10');
    expect(over1Pred.isCorrect).toBe(true);
    expect(over1Pred.pointsAwarded).toBe(10);
  });

  it('6. applies configurable PREDICTION_CORRECT_POINTS / PREDICTION_INCORRECT_POINTS on Over 2 settlement', async () => {
    const prevCorrect = process.env.PREDICTION_CORRECT_POINTS;
    const prevIncorrect = process.env.PREDICTION_INCORRECT_POINTS;

    try {
      process.env.PREDICTION_CORRECT_POINTS = '5';
      process.env.PREDICTION_INCORRECT_POINTS = '1';

      // Over 2: 2 SIXes + 4 DOTs = 12 runs -> '11+' bucket (Fan B HIT = +5, Fan A MISS = +1)
      await simulateNextBall(matchId, { forcedOutcome: 'SIX' });
      await simulateNextBall(matchId, { forcedOutcome: 'SIX' });
      await simulateNextBall(matchId, { forcedOutcome: 'DOT' });
      await simulateNextBall(matchId, { forcedOutcome: 'DOT' });
      await simulateNextBall(matchId, { forcedOutcome: 'DOT' });
      await simulateNextBall(matchId, { forcedOutcome: 'DOT' });

      const lbRes = await request(app).get(`/api/matches/${matchId}/leaderboard`);
      expect(lbRes.status).toBe(200);
      expect(lbRes.body.scoringConfig.configured).toBe(true);
      expect(lbRes.body.scoringConfig.correctPoints).toBe(5);
      expect(lbRes.body.scoringConfig.incorrectPoints).toBe(1);

      const entries = lbRes.body.leaderboard;
      expect(entries.length).toBe(2);

      // Fan B: 5 pts (Over 2 hit); Fan A: 10 (Over 1 default) + 1 (Over 2 configured miss) = 11 pts
      expect(entries[0].userId).toBe(fanAId);
      expect(entries[0].rank).toBe(1);
      expect(entries[0].totalPoints).toBe(11);
      expect(entries[0].correctPredictions).toBe(1);
      expect(entries[0].settledPredictions).toBe(2);
      expect(entries[0].accuracyPct).toBe(50);

      expect(entries[1].userId).toBe(fanBId);
      expect(entries[1].rank).toBe(2);
      expect(entries[1].totalPoints).toBe(5);
      expect(entries[1].correctPredictions).toBe(1);
      expect(entries[1].settledPredictions).toBe(1);
      expect(entries[1].accuracyPct).toBe(100);
    } finally {
      if (prevCorrect === undefined) delete process.env.PREDICTION_CORRECT_POINTS;
      else process.env.PREDICTION_CORRECT_POINTS = prevCorrect;
      if (prevIncorrect === undefined) delete process.env.PREDICTION_INCORRECT_POINTS;
      else process.env.PREDICTION_INCORRECT_POINTS = prevIncorrect;
    }
  });

  it('7. handles leaderboard ties cleanly with standard competition ranking (1, 1)', async () => {
    // Fan A has 11 pts, Fan B has 5 pts -> configure 6 pts correct / 0 incorrect so Fan B gains +6 => 11 == 11!
    const prevCorrect = process.env.PREDICTION_CORRECT_POINTS;
    const prevIncorrect = process.env.PREDICTION_INCORRECT_POINTS;
    try {
      process.env.PREDICTION_CORRECT_POINTS = '6';
      process.env.PREDICTION_INCORRECT_POINTS = '0';

      await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fanAToken}`)
        .send({ innings: 1, over: 3, bucket: '11+' })
        .expect(201);

      await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fanBToken}`)
        .send({ innings: 1, over: 3, bucket: '0-5' })
        .expect(201);

      // Over 3: 6 DOTs = 0 runs -> '0-5' bucket (Fan B +6 => 11, Fan A +0 => 11)
      for (let i = 0; i < 6; i += 1) {
        await simulateNextBall(matchId, { forcedOutcome: 'DOT' });
      }

      const lbRes = await request(app).get(`/api/matches/${matchId}/leaderboard`);
      expect(lbRes.status).toBe(200);
      expect(lbRes.body.leaderboard.length).toBe(2);
      expect(lbRes.body.leaderboard[0].totalPoints).toBe(11);
      expect(lbRes.body.leaderboard[1].totalPoints).toBe(11);
      expect(lbRes.body.leaderboard[0].rank).toBe(1);
      expect(lbRes.body.leaderboard[1].rank).toBe(1);
    } finally {
      if (prevCorrect === undefined) delete process.env.PREDICTION_CORRECT_POINTS;
      else process.env.PREDICTION_CORRECT_POINTS = prevCorrect;
      if (prevIncorrect === undefined) delete process.env.PREDICTION_INCORRECT_POINTS;
      else process.env.PREDICTION_INCORRECT_POINTS = prevIncorrect;
    }
  });
});
