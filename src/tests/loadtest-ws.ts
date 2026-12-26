import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { WebSocket } from 'ws';
import { db } from '../db/index.ts';
import { liveMatches } from '../db/schema.ts';
import { deleteUserById } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import { attachWebSocketEngine, type WsBallMessage } from '../server/realtime/wsServer.ts';
import { getJwtSecret } from '../server/services/auth.ts';
import { ensureMatchExists, simulateNextBall } from '../server/services/simulator.ts';

interface LatencyStats {
  totalFrames: number;
  expectedFrames: number;
  missingFrames: number;
  duplicateFrames: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)]!;
}

function computeStats(
  expectedFrames: number,
  missingFrames: number,
  duplicateFrames: number,
  latencies: number[],
): LatencyStats {
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    totalFrames: sorted.length,
    expectedFrames,
    missingFrames,
    duplicateFrames,
    minMs: sorted[0] ?? 0,
    avgMs: sorted.length > 0 ? Number((sum / sorted.length).toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

interface ClientTracker {
  ws: WebSocket;
  seqs: number[];
  latencies: number[];
  replayComplete: boolean;
}

async function runLoadTest(): Promise<void> {
  const clientCount = Number.parseInt(process.env['LOADTEST_CLIENTS'] ?? '50', 10);
  const ballCount = Number.parseInt(process.env['LOADTEST_BALLS'] ?? '5', 10);
  const liveMode = process.env['LOADTEST_MODE'] === 'live';
  const targetHttpUrl = process.env['LOADTEST_TARGET_URL']?.trim() || 'http://127.0.0.1:3000';

  const suffix = crypto.randomBytes(5).toString('hex');
  const fanEmail = `loadtest.fan.${suffix}@example.test`;
  const fanPassword = `LoadTest!${suffix}`;

  let httpServer: http.Server | null = null;
  let cleanupEngine: (() => Promise<void>) | null = null;
  let matchId = 'demo';
  let httpBase = targetHttpUrl;
  let wsBase = targetHttpUrl.replace(/^http/i, 'ws');
  let fanUserId = '';
  let fanToken = '';
  let createdMatch = false;

  try {
    if (!liveMode) {
      getJwtSecret();
      matchId = `test-load-${suffix}`;
      await ensureMatchExists({ matchId, name: '50-Client Load Test Match', totalOversLimit: 20 });
      createdMatch = true;

      const app = createApiApp(['http://localhost:3000']);
      httpServer = http.createServer(app);
      const engine = await attachWebSocketEngine(httpServer);
      cleanupEngine = () => engine.close();

      await new Promise<void>((resolve) => httpServer!.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address() as AddressInfo;
      httpBase = `http://127.0.0.1:${addr.port}`;
      wsBase = `ws://127.0.0.1:${addr.port}`;
    }

    // Create temporary FAN user via real signup API.
    const signupRes = await fetch(`${httpBase}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Load Test Fan',
        email: fanEmail,
        password: fanPassword,
      }),
    });
    if (!signupRes.ok) {
      throw new Error(`Signup failed with HTTP ${signupRes.status}`);
    }
    const signupBody = (await signupRes.json()) as {
      token: string;
      user: { id: string };
    };
    fanUserId = signupBody.user.id;
    fanToken = signupBody.token;

    // Fetch current lastSeq so clients only measure newly pushed live balls.
    let startSeq = 0;
    if (liveMode) {
      const matchesRes = await fetch(`${httpBase}/api/matches`);
      if (!matchesRes.ok) {
        throw new Error(`GET /api/matches failed with HTTP ${matchesRes.status}`);
      }
      const matchesBody = (await matchesRes.json()) as {
        matches: { matchId: string; lastSeq: number }[];
      };
      const demo = matchesBody.matches.find((m) => m.matchId === matchId);
      if (!demo) {
        throw new Error(`Match "${matchId}" not found on ${httpBase}`);
      }
      startSeq = demo.lastSeq;
    }

    // Open all WebSocket clients concurrently.
    const connectStart = Date.now();
    const trackers: ClientTracker[] = await Promise.all(
      Array.from({ length: clientCount }, () =>
        new Promise<ClientTracker>((resolve, reject) => {
          const ws = new WebSocket(
            `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${startSeq}&token=${encodeURIComponent(fanToken)}`,
          );
          const tracker: ClientTracker = {
            ws,
            seqs: [],
            latencies: [],
            replayComplete: false,
          };

          const timer = setTimeout(() => {
            ws.terminate();
            reject(new Error('WebSocket client connect timed out'));
          }, 10000);

          ws.on('message', (raw) => {
            const receivedAt = Date.now();
            const parsed = JSON.parse(raw.toString('utf8')) as { type: string };
            if (parsed.type === 'replay_complete') {
              tracker.replayComplete = true;
            } else if (parsed.type === 'ball') {
              const msg = parsed as WsBallMessage;
              tracker.seqs.push(msg.seq);
              tracker.latencies.push(Math.max(0, receivedAt - msg.persistedAt));
            }
          });

          ws.once('open', () => {
            clearTimeout(timer);
            resolve(tracker);
          });
          ws.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        }),
      ),
    );
    const connectDurationMs = Date.now() - connectStart;

    // Wait for every client to complete initial replay handoff.
    const replayWaitStart = Date.now();
    while (trackers.some((t) => !t.replayComplete)) {
      if (Date.now() - replayWaitStart > 15000) {
        throw new Error('Timed out waiting for all clients to finish replay_complete');
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    if (!liveMode) {
      // Trigger isolated deliveries on test match.
      for (let i = 0; i < ballCount; i += 1) {
        await simulateNextBall(matchId);
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    const waitTimeoutMs = liveMode ? ballCount * 4500 + 8000 : 12000;
    const deliveryStart = Date.now();
    while (trackers.some((t) => t.seqs.length < ballCount)) {
      if (Date.now() - deliveryStart > waitTimeoutMs) {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    // Collect reference sequence list from the client with the most deliveries.
    const baselineSeqs = Array.from(
      new Set(trackers.flatMap((t) => t.seqs)),
    )
      .sort((a, b) => a - b)
      .slice(0, ballCount);

    let missingFrames = 0;
    let duplicateFrames = 0;
    const allLatencies: number[] = [];

    for (const tracker of trackers) {
      const seen = new Set<number>();
      for (const seq of tracker.seqs) {
        if (seen.has(seq)) {
          duplicateFrames += 1;
        } else {
          seen.add(seq);
        }
      }
      for (const expectedSeq of baselineSeqs) {
        if (!seen.has(expectedSeq)) {
          missingFrames += 1;
        }
      }
      allLatencies.push(...tracker.latencies.slice(0, ballCount));
    }

    const stats = computeStats(
      clientCount * ballCount,
      missingFrames,
      duplicateFrames,
      allLatencies,
    );

    // Close all sockets cleanly.
    await Promise.all(
      trackers.map(
        (t) =>
          new Promise<void>((resolve) => {
            if (t.ws.readyState === WebSocket.CLOSED) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              t.ws.terminate();
              resolve();
            }, 2000);
            t.ws.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
            t.ws.close(1000, 'Load test finished');
          }),
      ),
    );

    console.log(
      JSON.stringify(
        {
          mode: liveMode ? 'live-server' : 'isolated-in-process',
          target: liveMode ? httpBase : 'in-process (Cloud SQL PostgreSQL)',
          matchId,
          clients: clientCount,
          ballsPerClient: ballCount,
          connectDurationMs,
          observedSeqs: baselineSeqs,
          stats,
          passedSub1SecondTarget:
            stats.missingFrames === 0 &&
            stats.duplicateFrames === 0 &&
            stats.totalFrames === stats.expectedFrames &&
            stats.maxMs < 1000,
        },
        null,
        2,
      ),
    );

    if (
      stats.missingFrames > 0 ||
      stats.duplicateFrames > 0 ||
      stats.totalFrames < stats.expectedFrames ||
      stats.maxMs >= 1000
    ) {
      process.exitCode = 1;
    }
  } finally {
    if (cleanupEngine) {
      await cleanupEngine();
    }
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    if (createdMatch) {
      await db.delete(liveMatches).where(eq(liveMatches.id, matchId));
    }
    if (fanUserId) {
      await deleteUserById(fanUserId);
    }
  }
}

runLoadTest()
  .then(() => {
    process.exit(process.exitCode ?? 0);
  })
  .catch((err) => {
    console.error('Load test failed:', err);
    process.exit(1);
  });
