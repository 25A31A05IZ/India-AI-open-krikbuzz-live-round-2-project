import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { eq } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../../db/index.ts';
import { liveMatches } from '../../db/schema.ts';
import type { ChatMessageDTO, WsChatMessage } from '../../shared/chatTypes.ts';
import type { BallEventDTO, ScoreboardDTO } from '../../shared/matchTypes.ts';
import { AuthTokenError, verifyAccessToken } from '../services/auth.ts';
import { buildScoreboardSnapshot, getBallsSince } from '../services/scoreboard.ts';
import { subscribeBallEvent } from '../services/simulator.ts';
import {
  RealtimePubSubBridge,
  type RealtimeBallBroadcast,
  type RealtimeChatBroadcast,
} from './pubsub.ts';

const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const REPLAY_BATCH_SIZE = 500;
const MAX_PAYLOAD_BYTES = 16 * 1024;
const HEARTBEAT_INTERVAL_MS = 25000;
const MAX_TOTAL_CONNECTIONS = 500;
const MAX_CONNECTIONS_PER_MATCH = 250;

export interface WsBallMessage {
  type: 'ball';
  seq: number;
  ball: BallEventDTO;
  scoreboard?: ScoreboardDTO;
  persistedAt: number;
  replayed?: boolean;
}

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  userId: string;
  role: 'FAN' | 'ADMIN';
  isAlive: boolean;
  replaying: boolean;
  lastSentSeq: number;
  liveBuffer: RealtimeBallBroadcast[];
}

export interface RealtimeEngineStats {
  totalClients: number;
  rooms: Record<string, number>;
  pubsub: ReturnType<RealtimePubSubBridge['getStatus']>;
}

function rejectUpgrade(socket: Duplex, statusCode: number, reason: string): void {
  const body = JSON.stringify({ error: reason });
  socket.write(
    `HTTP/1.1 ${statusCode} ${reason}\r\n` +
      `Content-Type: application/json\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      `Connection: close\r\n\r\n${body}`,
  );
  socket.destroy();
}

function extractToken(req: IncomingMessage, url: URL): string | null {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }

  const queryToken = url.searchParams.get('token')?.trim();
  if (queryToken) {
    return queryToken;
  }

  const protocolHeader = req.headers['sec-websocket-protocol'];
  if (typeof protocolHeader === 'string') {
    const parts = protocolHeader.split(',').map((p) => p.trim());
    const bearerIndex = parts.findIndex((p) => p.toLowerCase() === 'bearer');
    if (bearerIndex >= 0 && parts[bearerIndex + 1]) {
      return parts[bearerIndex + 1]!;
    }
  }

  return null;
}

function safeSend(ws: WebSocket, serialized: string): boolean {
  if (ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    ws.send(serialized);
    return true;
  } catch (error) {
    console.error('WebSocket send failed:', error instanceof Error ? error.message : 'Unknown');
    return false;
  }
}

export class RealtimeWebSocketEngine {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<TrackedClient>>();
  private readonly pubsub = new RealtimePubSubBridge();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeSimulator: (() => void) | null = null;
  private unsubscribePubSub: (() => void) | null = null;
  private unsubscribeChatPubSub: (() => void) | null = null;
  private totalClients = 0;

  constructor(private readonly httpServer: HttpServer) {
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
      perMessageDeflate: false,
      handleProtocols: (protocols) => {
        for (const p of protocols) {
          if (p.toLowerCase() === 'bearer') {
            return p;
          }
        }
        return false;
      },
    });

    this.wss.on('error', (err) => {
      console.warn('WebSocketServer error:', err.message);
    });
  }

  public async start(): Promise<void> {
    await this.pubsub.initialize();

    this.httpServer.on('upgrade', (req, socket, head) => {
      void this.handleUpgrade(req, socket, head);
    });

    this.unsubscribeSimulator = subscribeBallEvent((event) => {
      const broadcast: RealtimeBallBroadcast = {
        matchId: event.matchId,
        seq: event.ball.seq,
        ball: event.ball,
        scoreboard: event.scoreboard,
        persistedAt: event.persistedAt,
        originInstanceId: this.pubsub.instanceId,
      };
      this.broadcastLocal(broadcast);
      void this.pubsub.publishBall({
        matchId: broadcast.matchId,
        seq: broadcast.seq,
        ball: broadcast.ball,
        scoreboard: broadcast.scoreboard,
        persistedAt: broadcast.persistedAt,
      });
    });

    this.unsubscribePubSub = this.pubsub.onRemoteBall((event) => {
      this.broadcastLocal(event);
    });

    this.unsubscribeChatPubSub = this.pubsub.onRemoteChat((event) => {
      this.broadcastChatLocal(event);
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);

    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  private async handleUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    socket.on('error', () => {
      // Prevent unhandled 'error' events when clients abort mid-upgrade.
    });

    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    if (this.totalClients >= MAX_TOTAL_CONNECTIONS) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return;
    }

    // 1. Authenticate via JWT before accepting upgrade.
    const token = extractToken(req, url);
    if (!token) {
      rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    let userId: string;
    let role: 'FAN' | 'ADMIN';
    try {
      const claims = verifyAccessToken(token);
      userId = claims.userId;
      role = claims.role;
    } catch (error) {
      const reason =
        error instanceof AuthTokenError && error.code === 'TOKEN_EXPIRED'
          ? 'Token Expired'
          : 'Unauthorized';
      rejectUpgrade(socket, 401, reason);
      return;
    }

    // 2. Validate matchId and since sequence number.
    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId || !MATCH_ID_PATTERN.test(matchId)) {
      rejectUpgrade(socket, 400, 'Invalid matchId');
      return;
    }

    const rawSince = url.searchParams.get('since');
    if (rawSince !== null && !/^\d+$/.test(rawSince)) {
      rejectUpgrade(socket, 400, 'Invalid since');
      return;
    }
    const since = rawSince !== null ? Number.parseInt(rawSince, 10) : 0;
    if (!Number.isSafeInteger(since) || since < 0) {
      rejectUpgrade(socket, 400, 'Invalid since');
      return;
    }

    const existingRoomSize = this.rooms.get(matchId)?.size ?? 0;
    if (existingRoomSize >= MAX_CONNECTIONS_PER_MATCH) {
      rejectUpgrade(socket, 503, 'Match Room Full');
      return;
    }

    // 3. Verify match exists in PostgreSQL.
    try {
      const [match] = await db
        .select({ id: liveMatches.id })
        .from(liveMatches)
        .where(eq(liveMatches.id, matchId))
        .limit(1);

      if (!match) {
        rejectUpgrade(socket, 404, 'Match Not Found');
        return;
      }
    } catch (error) {
      console.error('WebSocket match lookup failed:', error);
      rejectUpgrade(socket, 500, 'Internal Server Error');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.onClientConnected({ ws, matchId, since, userId, role });
    });
  }

  private onClientConnected(params: {
    ws: WebSocket;
    matchId: string;
    since: number;
    userId: string;
    role: 'FAN' | 'ADMIN';
  }): void {
    const client: TrackedClient = {
      ws: params.ws,
      matchId: params.matchId,
      userId: params.userId,
      role: params.role,
      isAlive: true,
      replaying: true,
      lastSentSeq: params.since,
      liveBuffer: [],
    };

    // CRITICAL: register in room BEFORE running replay DB query to guarantee zero gap during handoff.
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set<TrackedClient>();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
    this.totalClients += 1;

    client.ws.on('pong', () => {
      client.isAlive = true;
    });

    client.ws.on('message', (raw) => {
      // Respond to application-level ping frames if sent by browser clients.
      try {
        const text = raw.toString('utf8');
        if (text === 'ping') {
          safeSend(client.ws, 'pong');
          return;
        }
        const parsed = JSON.parse(text) as { type?: unknown };
        if (parsed.type === 'ping') {
          safeSend(client.ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore non-JSON or unrecognized client messages safely.
      }
    });

    client.ws.on('close', () => {
      this.removeClient(client);
    });

    client.ws.on('error', () => {
      this.removeClient(client);
    });

    void this.runReplayToLiveHandoff(client);
  }

  private async runReplayToLiveHandoff(client: TrackedClient): Promise<void> {
    try {
      let hasMore = true;
      let replayedCount = 0;

      while (hasMore && client.ws.readyState === WebSocket.OPEN) {
        const missed = await getBallsSince({
          matchId: client.matchId,
          since: client.lastSentSeq,
          limit: REPLAY_BATCH_SIZE,
        });

        if (!missed || missed.length === 0) {
          hasMore = false;
          break;
        }

        for (const ball of missed) {
          if (client.ws.readyState !== WebSocket.OPEN) {
            return;
          }
          if (ball.seq <= client.lastSentSeq) {
            continue;
          }
          const message: WsBallMessage = {
            type: 'ball',
            seq: ball.seq,
            ball,
            persistedAt: new Date(ball.createdAt).getTime(),
            replayed: true,
          };
          safeSend(client.ws, JSON.stringify(message));
          client.lastSentSeq = ball.seq;
          replayedCount += 1;
        }

        hasMore = missed.length === REPLAY_BATCH_SIZE;
      }

      if (client.ws.readyState !== WebSocket.OPEN) {
        return;
      }

      // Synchronously drain buffered live events strictly after replay completes.
      client.liveBuffer.sort((a, b) => a.seq - b.seq);
      for (const event of client.liveBuffer) {
        if (event.seq <= client.lastSentSeq) {
          continue;
        }
        const message: WsBallMessage = {
          type: 'ball',
          seq: event.seq,
          ball: event.ball,
          scoreboard: event.scoreboard,
          persistedAt: event.persistedAt,
        };
        safeSend(client.ws, JSON.stringify(message));
        client.lastSentSeq = event.seq;
      }
      client.liveBuffer = [];
      client.replaying = false;

      // Send authoritative scoreboard snapshot + replay_complete marker.
      const scoreboard = await buildScoreboardSnapshot(client.matchId);
      if (client.ws.readyState === WebSocket.OPEN) {
        safeSend(
          client.ws,
          JSON.stringify({
            type: 'replay_complete',
            matchId: client.matchId,
            lastSeq: client.lastSentSeq,
            replayedCount,
            scoreboard,
          }),
        );
      }
    } catch (error) {
      console.error('WebSocket replay failed:', error instanceof Error ? error.message : 'Unknown');
      if (client.ws.readyState === WebSocket.OPEN) {
        safeSend(
          client.ws,
          JSON.stringify({ type: 'error', error: 'Unable to replay missed deliveries.' }),
        );
        client.ws.close(1011, 'Replay failed');
      }
      this.removeClient(client);
    }
  }

  public broadcastLocal(event: RealtimeBallBroadcast): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    // Pre-serialize once for all live subscribers in this match room.
    const message: WsBallMessage = {
      type: 'ball',
      seq: event.seq,
      ball: event.ball,
      scoreboard: event.scoreboard,
      persistedAt: event.persistedAt,
    };
    const serialized = JSON.stringify(message);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }
      if (client.replaying) {
        client.liveBuffer.push(event);
        continue;
      }
      if (event.seq <= client.lastSentSeq) {
        continue;
      }
      if (safeSend(client.ws, serialized)) {
        client.lastSentSeq = event.seq;
      }
    }
  }

  public broadcastChatLocal(event: RealtimeChatBroadcast): void {
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) {
      return;
    }

    const frame: WsChatMessage = {
      type: 'chat',
      matchId: event.matchId,
      message: event.message,
    };
    const serialized = JSON.stringify(frame);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.removeClient(client);
        continue;
      }
      safeSend(client.ws, serialized);
    }
  }

  public broadcastChat(message: ChatMessageDTO): void {
    const broadcast: RealtimeChatBroadcast = {
      matchId: message.matchId,
      message,
      originInstanceId: this.pubsub.instanceId,
    };
    this.broadcastChatLocal(broadcast);
    void this.pubsub.publishChat({
      matchId: message.matchId,
      message,
    });
  }

  private runHeartbeat(): void {
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          this.removeClient(client);
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          client.ws.terminate();
          this.removeClient(client);
        }
      }
    }
  }

  private removeClient(client: TrackedClient): void {
    const room = this.rooms.get(client.matchId);
    if (!room || !room.delete(client)) {
      return;
    }
    this.totalClients = Math.max(0, this.totalClients - 1);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  public getStats(): RealtimeEngineStats {
    const roomCounts: Record<string, number> = {};
    for (const [matchId, clients] of this.rooms.entries()) {
      roomCounts[matchId] = clients.size;
    }
    return {
      totalClients: this.totalClients,
      rooms: roomCounts,
      pubsub: this.pubsub.getStatus(),
    };
  }

  public async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubscribeSimulator) {
      this.unsubscribeSimulator();
      this.unsubscribeSimulator = null;
    }
    if (this.unsubscribePubSub) {
      this.unsubscribePubSub();
      this.unsubscribePubSub = null;
    }
    if (this.unsubscribeChatPubSub) {
      this.unsubscribeChatPubSub();
      this.unsubscribeChatPubSub = null;
    }

    for (const room of this.rooms.values()) {
      for (const client of room) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          client.ws.terminate();
        }
      }
    }
    this.rooms.clear();
    this.totalClients = 0;

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
    await this.pubsub.close();
  }
}

declare global {
  var _krikbuzzRealtimeEngine: RealtimeWebSocketEngine | undefined;
}

export function getRealtimeStats(): RealtimeEngineStats | null {
  return global._krikbuzzRealtimeEngine?.getStats() ?? null;
}

export function broadcastChatMessage(message: ChatMessageDTO): void {
  global._krikbuzzRealtimeEngine?.broadcastChat(message);
}

export async function attachWebSocketEngine(
  httpServer: HttpServer,
): Promise<RealtimeWebSocketEngine> {
  if (global._krikbuzzRealtimeEngine) {
    await global._krikbuzzRealtimeEngine.close();
  }
  const engine = new RealtimeWebSocketEngine(httpServer);
  await engine.start();
  global._krikbuzzRealtimeEngine = engine;
  return engine;
}
