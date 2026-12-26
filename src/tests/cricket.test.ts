import crypto from 'node:crypto';
import { eq, asc } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { liveBalls, liveMatches } from '../db/schema.ts';
import { deleteUserById, upsertAdminUser } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import { getJwtSecret, hashPassword } from '../server/services/auth.ts';
import {
  calculateEconomy,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
  shouldRotateStrike,
} from '../server/services/cricketRules.ts';
import {
  DEMO_MATCH_ID,
  ensureDemoMatchExists,
  ensureMatchExists,
  simulateNextBall,
} from '../server/services/simulator.ts';

const suffix = crypto.randomBytes(5).toString('hex');
const testMatchId = `test-engine-${suffix}`;
const fanEmail = `cricket.fan.${suffix}@example.test`;
const fanPassword = `FanCricket!${suffix}`;
const adminEmail = `cricket.admin.${suffix}@example.test`;
const adminPassword = `AdminCricket!${suffix}`;

const app = createApiApp(['http://localhost:3000']);

let fanUserId = '';
let fanToken = '';
let adminUserId = '';
let adminToken = '';

beforeAll(async () => {
  getJwtSecret();
  await ensureDemoMatchExists();
  await ensureMatchExists({
    matchId: testMatchId,
    name: 'Automated Test Match',
    totalOversLimit: 2,
  });

  // Create FAN via signup endpoint.
  const fanRes = await request(app).post('/api/auth/signup').send({
    name: 'Cricket Fan',
    email: fanEmail,
    password: fanPassword,
  });
  expect(fanRes.status).toBe(201);
  fanUserId = fanRes.body.user.id;
  fanToken = fanRes.body.token;

  // Create ADMIN via server-side upsert.
  const adminHash = await hashPassword(adminPassword);
  const admin = await upsertAdminUser({
    name: 'Cricket Admin',
    email: adminEmail,
    passwordHash: adminHash,
  });
  adminUserId = admin.id;
  const adminLogin = await request(app).post('/api/auth/login').send({
    email: adminEmail,
    password: adminPassword,
  });
  expect(adminLogin.status).toBe(200);
  adminToken = adminLogin.body.token;
});

afterAll(async () => {
  // Remove only the isolated test match & test users; never touch the live demo match.
  await db.delete(liveMatches).where(eq(liveMatches.id, testMatchId));
  if (fanUserId) await deleteUserById(fanUserId);
  if (adminUserId) await deleteUserById(adminUserId);
});

describe('Phase 3 Live Cricket Engine & Scoreboard', () => {
  it('1. demo match exists and is returned by GET /api/matches', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    const demo = res.body.matches.find((m: { matchId: string }) => m.matchId === DEMO_MATCH_ID);
    expect(demo).toBeDefined();
    expect(demo.matchId).toBe('demo');
    expect(typeof demo.scoreLabel).toBe('string');
    expect(typeof demo.overs).toBe('string');
  });

  it('8 & 9. pure cricket math and scoreboard calculations are exact', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(92)).toBe('15.2');
    expect(calculateRunRate(120, 92)).toBe(7.83);
    expect(calculateStrikeRate(45, 30)).toBe(150);
    expect(calculateEconomy(24, 18)).toBe(8);
    expect(shouldRotateStrike({ crossingRuns: 1, completedOver: false })).toBe(true);
    expect(shouldRotateStrike({ crossingRuns: 2, completedOver: false })).toBe(false);
    expect(shouldRotateStrike({ crossingRuns: 0, completedOver: true })).toBe(true);
    expect(shouldRotateStrike({ crossingRuns: 1, completedOver: true })).toBe(false);
  });

  it('2, 3 & 4. simulator generates deliveries stored in PostgreSQL with strictly increasing seq', async () => {
    const r1 = await simulateNextBall(testMatchId, { forcedOutcome: 'FOUR' });
    const r2 = await simulateNextBall(testMatchId, { forcedOutcome: 'SINGLE' });
    const r3 = await simulateNextBall(testMatchId, { forcedOutcome: 'DOT' });

    expect(r1.ball.seq).toBe(1);
    expect(r2.ball.seq).toBe(2);
    expect(r3.ball.seq).toBe(3);

    const dbBalls = await db
      .select()
      .from(liveBalls)
      .where(eq(liveBalls.matchId, testMatchId))
      .orderBy(asc(liveBalls.seq));

    expect(dbBalls.length).toBe(3);
    expect(dbBalls.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(r3.scoreboard.totalRuns).toBe(5);
    expect(r3.scoreboard.totalLegalBalls).toBe(3);
    expect(r3.scoreboard.overs).toBe('0.3');
  });

  it('5 & 6. illegal deliveries (WIDE & NO_BALL) do not increase legal ball count and update extras', async () => {
    const wide = await simulateNextBall(testMatchId, { forcedOutcome: 'WIDE' });
    expect(wide.ball.isLegal).toBe(false);
    expect(wide.ball.extraType).toBe('WIDE');
    expect(wide.ball.extras).toBe(1);
    expect(wide.scoreboard.totalLegalBalls).toBe(3);
    expect(wide.scoreboard.overs).toBe('0.3');
    expect(wide.scoreboard.extras).toBe(1);
    expect(wide.scoreboard.totalRuns).toBe(6);

    const noBall = await simulateNextBall(testMatchId, { forcedOutcome: 'NO_BALL' });
    expect(noBall.ball.isLegal).toBe(false);
    expect(noBall.ball.extraType).toBe('NO_BALL');
    expect(noBall.ball.extras).toBe(1);
    expect(noBall.ball.runs).toBe(1);
    expect(noBall.scoreboard.totalLegalBalls).toBe(3);
    expect(noBall.scoreboard.overs).toBe('0.3');
    expect(noBall.scoreboard.extras).toBe(2);
    expect(noBall.scoreboard.totalRuns).toBe(8);
  });

  it('7. wicket updates totalWickets and marks batter out', async () => {
    const wicket = await simulateNextBall(testMatchId, { forcedOutcome: 'WICKET' });
    expect(wicket.ball.isWicket).toBe(true);
    expect(wicket.ball.isLegal).toBe(true);
    expect(wicket.scoreboard.totalWickets).toBe(1);
    expect(wicket.scoreboard.totalLegalBalls).toBe(4);
    expect(wicket.scoreboard.overs).toBe('0.4');
    expect(wicket.scoreboard.battingCard.some((b) => b.isOut)).toBe(true);
  });

  it('8b. completing 6 legal balls rolls overs to 1.0 even with prior illegal balls', async () => {
    await simulateNextBall(testMatchId, { forcedOutcome: 'SIX' }); // legal #5
    const sixth = await simulateNextBall(testMatchId, { forcedOutcome: 'DOUBLE' }); // legal #6
    expect(sixth.scoreboard.totalLegalBalls).toBe(6);
    expect(sixth.scoreboard.overs).toBe('1.0');
    expect(sixth.scoreboard.totalRuns).toBe(16);
    expect(sixth.scoreboard.scoreLabel).toBe('16/1');
  });

  it('10 & 11. balls API returns ascending sequence order and respects since=:seq', async () => {
    const allRes = await request(app).get(`/api/matches/${testMatchId}/balls?since=0`);
    expect(allRes.status).toBe(200);
    expect(allRes.body.balls.length).toBe(8);
    expect(allRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);

    const sinceRes = await request(app).get(`/api/matches/${testMatchId}/balls?since=5`);
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([6, 7, 8]);
  });

  it('12. unauthorized user cannot access simulate endpoint (401)', async () => {
    const res = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .send({ action: 'ball' });
    expect(res.status).toBe(401);
  });

  it('13. FAN user cannot access admin simulate endpoint (403)', async () => {
    const res = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'ball' });
    expect(res.status).toBe(403);
  });

  it('14. ADMIN user can trigger authorized simulation (200)', async () => {
    const res = await request(app)
      .post(`/api/matches/${testMatchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'ball', outcome: 'SINGLE' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('simulated');
    expect(res.body.ball.seq).toBe(9);
    expect(res.body.scoreboard.totalRuns).toBe(17);
  });

  it('15. ensureMatchExists preserves history after simulated server restart and resumes seq', async () => {
    await ensureMatchExists({ matchId: testMatchId, name: 'Should Not Reset' });
    const next = await simulateNextBall(testMatchId, { forcedOutcome: 'DOT' });
    expect(next.ball.seq).toBe(10);
    expect(next.scoreboard.totalRuns).toBe(17);
    expect(next.scoreboard.totalWickets).toBe(1);
    expect(next.scoreboard.lastSeq).toBe(10);
  });
});
