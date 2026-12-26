import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { liveMatches } from '../db/schema.ts';
import { deleteUserById } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import {
  attachWebSocketEngine,
  type RealtimeWebSocketEngine,
  type WsBallMessage,
} from '../server/realtime/wsServer.ts';
import { getJwtSecret } from '../server/services/auth.ts';
import { ensureMatchExists, simulateNextBall } from '../server/services/simulator.ts';

interface WsReplayCompleteFrame {
  type: 'replay_complete';
  matchId: string;
  lastSeq: number;
  replayedCount: number;
  scoreboard?: { matchId: string; lastSeq: number; totalRuns: number } | null;
}

interface WsPongFrame {
  type: 'pong';
  ts: number;
}

type ParsedFrame = WsBallMessage | WsReplayCompleteFrame | WsPongFrame | { type: string };

const suffix = crypto.randomBytes(5).toString('hex');
const matchA = `test-ws-a-${suffix}`;
const matchB = `test-ws-b-${suffix}`;
const fanEmail = `ws.fan.${suffix}@example.test`;
const fanPassword = `WsFanPass!${suffix}`;

const app = createApiApp(['http://localhost:3000']);
let httpServer: http.Server;
let wsEngine: RealtimeWebSocketEngine;
let baseWsUrl = '';
let baseHttpUrl = '';
let fanUserId = '';
let fanToken = '';

function openWs(
  pathAndQuery: string,
  options?: { headers?: Record<string, string>; protocols?: string[] },
): Promise<{
  ws: WebSocket;
  balls: WsBallMessage[];
  ballLatenciesMs: number[];
  all: ParsedFrame[];
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${baseWsUrl}${pathAndQuery}`,
      options?.protocols,
      options?.headers ? { headers: options.headers } : undefined,
    );
    const collector = collectFrames(ws);

    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`WebSocket open timed out for ${pathAndQuery}`));
    }, 8000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve({ ws, ...collector });
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function expectUpgradeRejected(
  pathAndQuery: string,
  expectedStatus: number,
  headers?: Record<string, string>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseWsUrl}${pathAndQuery}`, { headers });
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        ws.terminate();
        reject(new Error(`Expected HTTP ${expectedStatus} rejection for ${pathAndQuery}, timed out`));
      }
    }, 8000);

    ws.once('unexpected-response', (_req, res) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        ws.terminate();
        if (res.statusCode !== expectedStatus) {
          reject(
            new Error(
              `Expected HTTP ${expectedStatus} for ${pathAndQuery}, received ${res.statusCode}`,
            ),
          );
          return;
        }
        resolve();
      }
    });

    ws.once('open', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        ws.close();
        reject(new Error(`Expected HTTP ${expectedStatus} rejection, but socket opened`));
      }
    });

    ws.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

function closeWs(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ws.terminate();
      resolve();
    }, 2000);
    ws.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      ws.close(1000, 'test complete');
    } catch {
      ws.terminate();
    }
  });
}

function collectFrames(ws: WebSocket): {
  balls: WsBallMessage[];
  ballLatenciesMs: number[];
  all: ParsedFrame[];
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
} {
  const balls: WsBallMessage[] = [];
  const ballLatenciesMs: number[] = [];
  const all: ParsedFrame[] = [];
  const waiters = new Set<() => void>();

  ws.on('message', (raw) => {
    const receivedAt = Date.now();
    const text = raw.toString('utf8');
    if (text === 'pong') {
      all.push({ type: 'pong_text' });
    } else {
      const parsed = JSON.parse(text) as ParsedFrame;
      all.push(parsed);
      if (parsed.type === 'ball') {
        const b = parsed as WsBallMessage;
        balls.push(b);
        ballLatenciesMs.push(Math.max(0, receivedAt - b.persistedAt));
      }
    }
    for (const notify of waiters) {
      notify();
    }
  });

  const waitFor = (predicate: () => boolean, timeoutMs = 8000): Promise<void> => {
    if (predicate()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(
          new Error(
            `Timed out waiting for WebSocket frames (received ${balls.length} balls: [${balls.map((b) => b.seq).join(',')}])`,
          ),
        );
      }, timeoutMs);
      const check = () => {
        if (predicate()) {
          clearTimeout(timer);
          waiters.delete(check);
          resolve();
        }
      };
      waiters.add(check);
    });
  };

  return { balls, ballLatenciesMs, all, waitFor };
}

beforeAll(async () => {
  getJwtSecret();
  await ensureMatchExists({ matchId: matchA, name: 'WS Test Match A', totalOversLimit: 20 });
  await ensureMatchExists({ matchId: matchB, name: 'WS Test Match B', totalOversLimit: 20 });

  httpServer = http.createServer(app);
  wsEngine = await attachWebSocketEngine(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address() as AddressInfo;
  baseHttpUrl = `http://127.0.0.1:${addr.port}`;
  baseWsUrl = `ws://127.0.0.1:${addr.port}`;

  const signupRes = await request(app).post('/api/auth/signup').send({
    name: 'Realtime Test Fan',
    email: fanEmail,
    password: fanPassword,
  });
  expect(signupRes.status).toBe(201);
  fanUserId = signupRes.body.user.id;
  fanToken = signupRes.body.token;
});

afterAll(async () => {
  if (wsEngine) {
    await wsEngine.close();
  }
  if (httpServer) {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
  await db.delete(liveMatches).where(eq(liveMatches.id, matchA));
  await db.delete(liveMatches).where(eq(liveMatches.id, matchB));
  if (fanUserId) {
    await deleteUserById(fanUserId);
  }
});

describe('Phase 4 Production WebSocket Engine', () => {
  it('1. rejects missing, invalid, and expired JWT tokens with HTTP 401', async () => {
    await expectUpgradeRejected(`/ws?matchId=${matchA}&since=0`, 401);
    await expectUpgradeRejected(`/ws?matchId=${matchA}&since=0&token=not-a-jwt`, 401);

    const expiredToken = jwt.sign(
      { sub: fanUserId, email: fanEmail, role: 'FAN', name: 'Expired' },
      getJwtSecret(),
      { algorithm: 'HS256', expiresIn: -10 },
    );
    await expectUpgradeRejected(`/ws?matchId=${matchA}&since=0&token=${expiredToken}`, 401);
  });

  it('2. validates matchId format (400), existence (404), and since integer (400)', async () => {
    await expectUpgradeRejected(`/ws?since=0&token=${fanToken}`, 400);
    await expectUpgradeRejected(`/ws?matchId=bad$id!&since=0&token=${fanToken}`, 400);
    await expectUpgradeRejected(`/ws?matchId=nonexistent-match-xyz&since=0&token=${fanToken}`, 404);
    await expectUpgradeRejected(`/ws?matchId=${matchA}&since=-1&token=${fanToken}`, 400);
    await expectUpgradeRejected(`/ws?matchId=${matchA}&since=abc&token=${fanToken}`, 400);
  });

  it('3. accepts valid connections via query token, Authorization header, and Sec-WebSocket-Protocol', async () => {
    const c1 = await openWs(`/ws?matchId=${matchA}&since=0&token=${fanToken}`);
    const c2 = await openWs(`/ws?matchId=${matchA}&since=0`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    const c3 = await openWs(`/ws?matchId=${matchA}&since=0`, {
      protocols: ['bearer', fanToken],
    });

    try {
      await Promise.all([
        c1.waitFor(() => c1.all.some((m) => m.type === 'replay_complete')),
        c2.waitFor(() => c2.all.some((m) => m.type === 'replay_complete')),
        c3.waitFor(() => c3.all.some((m) => m.type === 'replay_complete')),
      ]);

      // Respond to JSON ping heartbeat.
      c1.ws.send(JSON.stringify({ type: 'ping' }));
      await c1.waitFor(() => c1.all.some((m) => m.type === 'pong'));
      expect(c3.ws.protocol.toLowerCase()).toBe('bearer');
    } finally {
      await Promise.all([closeWs(c1.ws), closeWs(c2.ws), closeWs(c3.ws)]);
    }
  });

  it('4, 5 & 6. broadcasts exact ball contract JSON with strictly increasing seq to multiple clients', async () => {
    const c1 = await openWs(`/ws?matchId=${matchA}&since=0&token=${fanToken}`);
    const c2 = await openWs(`/ws?matchId=${matchA}&since=0&token=${fanToken}`);

    try {
      await Promise.all([
        c1.waitFor(() => c1.all.some((m) => m.type === 'replay_complete')),
        c2.waitFor(() => c2.all.some((m) => m.type === 'replay_complete')),
      ]);

      await simulateNextBall(matchA, { forcedOutcome: 'FOUR' });
      await simulateNextBall(matchA, { forcedOutcome: 'WICKET' });
      await simulateNextBall(matchA, { forcedOutcome: 'WIDE' });

      await Promise.all([
        c1.waitFor(() => c1.balls.length >= 3),
        c2.waitFor(() => c2.balls.length >= 3),
      ]);

      expect(c1.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
      expect(c2.balls.map((b) => b.seq)).toEqual([1, 2, 3]);

      const first = c1.balls[0]!;
      expect(first.type).toBe('ball');
      expect(first.seq).toBe(1);
      expect(typeof first.ball.id).toBe('string');
      expect(first.ball.matchId).toBe(matchA);
      expect(first.ball.runs).toBe(4);
      expect(first.ball.isWicket).toBe(false);
      expect(first.ball.isLegal).toBe(true);
      expect(typeof first.persistedAt).toBe('number');
      expect(first.scoreboard?.matchId).toBe(matchA);

      expect(c1.balls[1]!.ball.isWicket).toBe(true);
      expect(c1.balls[2]!.ball.isLegal).toBe(false);
    } finally {
      await Promise.all([closeWs(c1.ws), closeWs(c2.ws)]);
    }
  });

  it('7. isolates match rooms so clients never receive unrelated match deliveries', async () => {
    const cA = await openWs(`/ws?matchId=${matchA}&since=3&token=${fanToken}`);
    const cB = await openWs(`/ws?matchId=${matchB}&since=0&token=${fanToken}`);

    try {
      await Promise.all([
        cA.waitFor(() => cA.all.some((m) => m.type === 'replay_complete')),
        cB.waitFor(() => cB.all.some((m) => m.type === 'replay_complete')),
      ]);

      await simulateNextBall(matchB, { forcedOutcome: 'SIX' });
      await cB.waitFor(() => cB.balls.length >= 1);

      // Wait briefly to verify matchA receives zero cross-match events.
      await new Promise((r) => setTimeout(r, 200));
      expect(cB.balls.map((b) => b.seq)).toEqual([1]);
      expect(cB.balls[0]!.ball.matchId).toBe(matchB);
      expect(cA.balls.length).toBe(0);
    } finally {
      await Promise.all([closeWs(cA.ws), closeWs(cB.ws)]);
    }
  });

  it('9, 10 & 11. replays missed balls in exact order on reconnect with zero duplicates into live', async () => {
    // Client previously received up to seq 3. Balls 4, 5, 6, 7 occur while disconnected.
    await simulateNextBall(matchA, { forcedOutcome: 'DOT' }); // 4
    await simulateNextBall(matchA, { forcedOutcome: 'SINGLE' }); // 5
    await simulateNextBall(matchA, { forcedOutcome: 'DOUBLE' }); // 6
    await simulateNextBall(matchA, { forcedOutcome: 'FOUR' }); // 7

    const c = await openWs(`/ws?matchId=${matchA}&since=3&token=${fanToken}`);
    try {
      await c.waitFor(() => c.all.some((m) => m.type === 'replay_complete'));
      expect(c.balls.map((b) => b.seq)).toEqual([4, 5, 6, 7]);
      expect(c.balls.every((b) => b.replayed === true)).toBe(true);

      // Continue with live ball 8 and verify seamless non-duplicate handoff.
      await simulateNextBall(matchA, { forcedOutcome: 'SIX' }); // 8
      await c.waitFor(() => c.balls.length >= 5);

      expect(c.balls.map((b) => b.seq)).toEqual([4, 5, 6, 7, 8]);
      expect(c.balls[4]!.replayed).toBeUndefined();
    } finally {
      await closeWs(c.ws);
    }
  });

  it('12. guarantees gap-free, duplicate-free replay-to-live handoff under concurrent writes', async () => {
    // Currently at seq 8 in matchA. Fire 4 new balls concurrently while client reconnects at since=5.
    const clientPromise = openWs(`/ws?matchId=${matchA}&since=5&token=${fanToken}`);
    const writesPromise = Promise.all([
      simulateNextBall(matchA, { forcedOutcome: 'DOT' }),
      simulateNextBall(matchA, { forcedOutcome: 'SINGLE' }),
      simulateNextBall(matchA, { forcedOutcome: 'FOUR' }),
      simulateNextBall(matchA, { forcedOutcome: 'DOUBLE' }),
    ]);

    const c = await clientPromise;
    try {
      await writesPromise;
      await c.waitFor(() => c.balls.length >= 7, 10000);
      // Allow any trailing frame briefly so duplicates would surface if buggy.
      await new Promise((r) => setTimeout(r, 150));

      const seqs = c.balls.map((b) => b.seq);
      expect(seqs).toEqual([6, 7, 8, 9, 10, 11, 12]);
      expect(new Set(seqs).size).toBe(seqs.length);
    } finally {
      await closeWs(c.ws);
    }
  });

  it('8. delivers every live ball to 50 concurrent clients with latency under 1000ms', async () => {
    const clientCount = 50;
    const ballCount = 5;
    const startSeq = 12;

    const clients = await Promise.all(
      Array.from({ length: clientCount }, () =>
        openWs(`/ws?matchId=${matchA}&since=${startSeq}&token=${fanToken}`),
      ),
    );

    try {
      // Wait for all 50 clients to finish handshake before firing live deliveries.
      await Promise.all(
        clients.map((c) => c.waitFor(() => c.all.some((m) => m.type === 'replay_complete'), 10000)),
      );

      const expectedSeqs = Array.from({ length: ballCount }, (_, idx) => startSeq + idx + 1);
      for (let i = 0; i < ballCount; i += 1) {
        await simulateNextBall(matchA, { forcedOutcome: i % 2 === 0 ? 'FOUR' : 'SINGLE' });
      }

      await Promise.all(clients.map((c) => c.waitFor(() => c.balls.length >= ballCount, 10000)));

      const allLatencies: number[] = [];
      for (const c of clients) {
        const seqs = c.balls.map((b) => b.seq);
        expect(seqs).toEqual(expectedSeqs);
        expect(new Set(seqs).size).toBe(ballCount);
        allLatencies.push(...c.ballLatenciesMs);
      }

      const maxLatency = Math.max(...allLatencies);
      const avgLatency = allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length;
      console.log(
        `[50-client test] ${allLatencies.length}/${clientCount * ballCount} deliveries received | avg=${avgLatency.toFixed(1)}ms max=${maxLatency}ms`,
      );
      expect(maxLatency).toBeLessThan(1000);
    } finally {
      await Promise.all(clients.map((c) => closeWs(c.ws)));
    }
  }, 25000);

  it('13 & 14. reports accurate pub/sub scaling status and realtime health diagnostics', async () => {
    // Allow server close callbacks to settle after 50-client teardown.
    await new Promise((r) => setTimeout(r, 100));

    const healthRes = await fetch(`${baseHttpUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: 'ok' });

    const statusRes = await fetch(`${baseHttpUrl}/api/realtime/status`);
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as {
      websocketActive: boolean;
      totalClients: number;
      mode: string;
      redisConfigured: boolean;
      redisConnected: boolean;
    };
    expect(status.websocketActive).toBe(true);
    expect(status.totalClients).toBe(0);
    if (!process.env['REDIS_URL']) {
      expect(status.mode).toBe('single-instance');
      expect(status.redisConfigured).toBe(false);
      expect(status.redisConnected).toBe(false);
    }
  });
});
