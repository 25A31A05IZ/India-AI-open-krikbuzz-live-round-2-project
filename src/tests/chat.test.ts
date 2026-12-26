import http from 'node:http';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../db/index.ts';
import { liveChatMessages, liveMatches } from '../db/schema.ts';
import { deleteUserById } from '../db/users.ts';
import { createApiApp } from '../server/app.ts';
import { attachWebSocketEngine } from '../server/realtime/wsServer.ts';
import { getJwtSecret } from '../server/services/auth.ts';
import {
  postModeratedChatMessage,
  sanitizeChatText,
} from '../server/services/chat.ts';
import { ModerationError } from '../server/services/moderation.ts';
import { ensureMatchExists } from '../server/services/simulator.ts';

const suffix = crypto.randomBytes(5).toString('hex');
const matchA = `test-chat-a-${suffix}`;
const matchB = `test-chat-b-${suffix}`;

const user1Email = `chat.u1.${suffix}@example.test`;
const user2Email = `chat.u2.${suffix}@example.test`;
const rateUserEmail = `chat.rl.${suffix}@example.test`;
const password = `ChatPass!${suffix}`;

const app = createApiApp(['http://localhost:3000']);
let server: http.Server;
let port = 0;

let user1Id = '';
let user1Token = '';
let user2Id = '';
let user2Token = '';
let rateUserId = '';
let rateUserToken = '';

interface ChatFrame {
  type: string;
  matchId?: string;
  message?: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  };
}

function connectWs(matchId: string, token: string): Promise<{
  ws: WebSocket;
  frames: ChatFrame[];
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=${encodeURIComponent(matchId)}&since=0`,
      ['bearer', token],
    );
    const frames: ChatFrame[] = [];
    ws.on('message', (data) => {
      try {
        frames.push(JSON.parse(data.toString('utf8')) as ChatFrame);
      } catch {
        // Ignore non-JSON frames.
      }
    });
    ws.once('open', () => resolve({ ws, frames }));
    ws.once('error', reject);
  });
}

async function waitForChatFrame(
  frames: ChatFrame[],
  predicate: (f: ChatFrame) => boolean,
  timeoutMs = 5000,
): Promise<ChatFrame | undefined> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = frames.find(predicate);
    if (match) return match;
    await new Promise((r) => setTimeout(r, 40));
  }
  return undefined;
}

beforeAll(async () => {
  getJwtSecret();

  await ensureMatchExists({ matchId: matchA, name: 'Chat Match A', totalOversLimit: 5 });
  await ensureMatchExists({ matchId: matchB, name: 'Chat Match B', totalOversLimit: 5 });

  server = http.createServer(app);
  await attachWebSocketEngine(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve();
    });
  });

  const u1 = await request(app).post('/api/auth/signup').send({
    name: 'Riya Chat',
    email: user1Email,
    password,
  });
  expect(u1.status).toBe(201);
  user1Id = u1.body.user.id;
  user1Token = u1.body.token;

  const u2 = await request(app).post('/api/auth/signup').send({
    name: 'Kabir Chat',
    email: user2Email,
    password,
  });
  expect(u2.status).toBe(201);
  user2Id = u2.body.user.id;
  user2Token = u2.body.token;

  const rl = await request(app).post('/api/auth/signup').send({
    name: 'Rate Tester',
    email: rateUserEmail,
    password,
  });
  expect(rl.status).toBe(201);
  rateUserId = rl.body.user.id;
  rateUserToken = rl.body.token;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    if (global._krikbuzzRealtimeEngine) {
      void global._krikbuzzRealtimeEngine.close().finally(() => {
        server.close(() => resolve());
      });
    } else {
      server.close(() => resolve());
    }
  });

  await db.delete(liveChatMessages).where(eq(liveChatMessages.matchId, matchA));
  await db.delete(liveChatMessages).where(eq(liveChatMessages.matchId, matchB));
  await db.delete(liveMatches).where(eq(liveMatches.id, matchA));
  await db.delete(liveMatches).where(eq(liveMatches.id, matchB));
  for (const id of [user1Id, user2Id, rateUserId]) {
    if (id) await deleteUserById(id);
  }
});

describe('Real-Time Fan Chat Module', () => {
  it('1. rejects unauthenticated POST with 401 and invalid match IDs with 400/404', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .send({ text: 'Hello everyone!' });
    expect(unauth.status).toBe(401);

    const badMatch = await request(app)
      .post('/api/matches/bad$match!/chat')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ text: 'Hello!' });
    expect(badMatch.status).toBe(400);

    const missingMatch = await request(app)
      .post('/api/matches/nonexistent-chat-999/chat')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ text: 'Hello!' });
    expect(missingMatch.status).toBe(404);
  });

  it('2. sanitizes XSS / HTML / script payloads and rejects empty sanitized text with 400', async () => {
    expect(sanitizeChatText('<script>alert(1)</script>Great shot!')).toBe('Great shot!');
    expect(sanitizeChatText('<img src=x onerror=alert(1)>   Six!!')).toBe('Six!!');
    expect(sanitizeChatText('javascript:alert(1)')).toBe('alert(1)');
    expect(sanitizeChatText('<script>alert(1)</script>')).toBe('');

    const xssOnly = await request(app)
      .post(`/api/matches/${matchA}/chat`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ text: '<script>alert("xss")</script>' });
    expect(xssOnly.status).toBe(400);
    expect(xssOnly.body.code).toBe('INVALID_MESSAGE');
  });

  it('3. fails CLOSED (503) when GEMINI_API_KEY is missing — never silently accepts messages', async () => {
    const prevKey = process.env['GEMINI_API_KEY'];
    try {
      delete process.env['GEMINI_API_KEY'];
      const res = await request(app)
        .post(`/api/matches/${matchA}/chat`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ text: 'Nice boundary!' });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('MODERATION_UNAVAILABLE');

      const stored = await db
        .select()
        .from(liveChatMessages)
        .where(eq(liveChatMessages.matchId, matchA));
      expect(stored.length).toBe(0);
    } finally {
      if (prevKey !== undefined) process.env['GEMINI_API_KEY'] = prevKey;
    }
  });

  it('4. persists clean cricket message via real AI moderation, broadcasts to Match A only, and isolates Match B', async () => {
    const connA = await connectWs(matchA, user2Token);
    const connB = await connectWs(matchB, user2Token);

    try {
      const postRes = await request(app)
        .post(`/api/matches/${matchA}/chat`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ text: '<b>What a thrilling cover drive!</b> Go team!' });

      expect(postRes.status).toBe(201);
      const sent = postRes.body.message;
      expect(sent.matchId).toBe(matchA);
      expect(sent.userName).toBe('Riya Chat');
      // HTML tags sanitized out before DB storage and broadcast.
      expect(sent.text).toBe('What a thrilling cover drive! Go team!');
      expect(sent.createdAt).toBeTruthy();

      // Match A WebSocket client receives real-time chat frame.
      const frameA = await waitForChatFrame(
        connA.frames,
        (f) => f.type === 'chat' && f.message?.id === sent.id,
      );
      expect(frameA).toBeDefined();
      expect(frameA?.matchId).toBe(matchA);
      expect(frameA?.message?.text).toBe('What a thrilling cover drive! Go team!');

      // Wait briefly and confirm Match B WebSocket client NEVER received it.
      await new Promise((r) => setTimeout(r, 300));
      const leakedToB = connB.frames.some(
        (f) => f.type === 'chat' && f.message?.id === sent.id,
      );
      expect(leakedToB).toBe(false);

      // Verify persisted in PostgreSQL and exposed via GET /api/matches/:id/chat.
      const historyA = await request(app).get(`/api/matches/${matchA}/chat`);
      expect(historyA.status).toBe(200);
      expect(historyA.body.messages.some((m: { id: string }) => m.id === sent.id)).toBe(true);

      const historyB = await request(app).get(`/api/matches/${matchB}/chat`);
      expect(historyB.status).toBe(200);
      expect(historyB.body.messages.length).toBe(0);
    } finally {
      connA.ws.close();
      connB.ws.close();
    }
  }, 25000);

  it('5. rejects abusive messages with HTTP 422 via real AI moderation and never stores or broadcasts them', async () => {
    const connA = await connectWs(matchA, user2Token);
    const beforeRows = await db
      .select()
      .from(liveChatMessages)
      .where(eq(liveChatMessages.matchId, matchA));

    try {
      const abusiveText =
        'You worthless idiot scum, I hate you and I hope you get violently hurt tonight!';
      const res = await request(app)
        .post(`/api/matches/${matchA}/chat`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ text: abusiveText });

      expect(res.status).toBe(422);
      expect(res.body.code).toBe('MODERATION_REJECTED');

      // Confirm DB row count did NOT increase.
      const afterRows = await db
        .select()
        .from(liveChatMessages)
        .where(eq(liveChatMessages.matchId, matchA));
      expect(afterRows.length).toBe(beforeRows.length);

      // Confirm rejected message was NEVER broadcast over WebSocket.
      await new Promise((r) => setTimeout(r, 300));
      const leaked = connA.frames.some(
        (f) => f.type === 'chat' && f.message?.text.includes('worthless idiot'),
      );
      expect(leaked).toBe(false);
    } finally {
      connA.ws.close();
    }
  }, 25000);

  it('6. enforces strict per-user rate limit of 5 messages per 10 seconds (6th -> 429)', async () => {
    // Use invalid empty XSS text for speed? No, rate limiter runs BEFORE validateBody so even
    // valid-looking messages or empty payloads count — let's send 5 fast messages that pass schema
    // and check headers + 6th returning exact 429 RATE_LIMITED with retryAfterSeconds!
    const statuses: number[] = [];
    let lastRateRes: request.Response | null = null;

    // Note: each POST invokes real Gemini moderation (~1.2s each, total ~6s < 10s window).
    // Sending in parallel hits the exact same 10-second window atomically for rateUserId!
    const promises = Array.from({ length: 6 }, (_, i) =>
      request(app)
        .post(`/api/matches/${matchA}/chat`)
        .set('Authorization', `Bearer ${rateUserToken}`)
        .send({ text: `Go team! Cheer #${i + 1}` }),
    );
    const responses = await Promise.all(promises);
    for (const r of responses) {
      statuses.push(r.status);
      if (r.status === 429) lastRateRes = r;
    }

    const rateLimitedCount = statuses.filter((s) => s === 429).length;
    expect(rateLimitedCount).toBe(1);
    expect(lastRateRes).not.toBeNull();
    expect(lastRateRes?.body.code).toBe('RATE_LIMITED');
    expect(typeof lastRateRes?.body.retryAfterSeconds).toBe('number');
    expect(lastRateRes?.headers['ratelimit-limit']).toBe('5');
  }, 25000);

  it('7. service layer enforces fail-closed moderation and never calls broadcast on rejection', async () => {
    let broadcastCalled = false;
    await expect(
      postModeratedChatMessage(
        {
          matchId: matchA,
          userId: user1Id,
          rawText: 'Blocked sample',
        },
        {
          moderator: async () => ({
            allowed: false,
            category: 'harassment',
            reason: 'Simulated rejection check for unit isolation.',
          }),
          broadcast: () => {
            broadcastCalled = true;
          },
        },
      ),
    ).rejects.toThrow(ModerationError);
    expect(broadcastCalled).toBe(false);
  });
});
