import crypto from 'node:crypto';
import Redis from 'ioredis';
import type { ChatMessageDTO } from '../../shared/chatTypes.ts';
import type { BallEventDTO, ScoreboardDTO } from '../../shared/matchTypes.ts';

export interface RealtimeBallBroadcast {
  matchId: string;
  seq: number;
  ball: BallEventDTO;
  scoreboard: ScoreboardDTO;
  persistedAt: number;
  originInstanceId: string;
}

export interface RealtimeChatBroadcast {
  matchId: string;
  message: ChatMessageDTO;
  originInstanceId: string;
}

export type PubSubMode = 'redis' | 'single-instance';

export interface PubSubStatus {
  mode: PubSubMode;
  redisConfigured: boolean;
  redisConnected: boolean;
  instanceId: string;
}

const CHANNEL_PREFIX = 'krikbuzz:balls:';
const CHANNEL_PATTERN = `${CHANNEL_PREFIX}*`;
const CHAT_CHANNEL_PREFIX = 'krikbuzz:chat:';
const CHAT_CHANNEL_PATTERN = `${CHAT_CHANNEL_PREFIX}*`;

type DeliveryHandler = (event: RealtimeBallBroadcast) => void;
type ChatDeliveryHandler = (event: RealtimeChatBroadcast) => void;

function parseRedisUrl(rawValue: string | undefined): {
  url: string | null;
  reason: 'unset' | 'invalid' | null;
} {
  if (!rawValue) return { url: null, reason: 'unset' };
  let candidate = rawValue.trim();
  if (
    candidate.length >= 2 &&
    ((candidate.startsWith('"') && candidate.endsWith('"')) ||
      (candidate.startsWith("'") && candidate.endsWith("'")))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  const lower = candidate.toLowerCase();
  if (
    !candidate ||
    lower === 'none' ||
    lower === 'disabled' ||
    lower === 'off' ||
    lower === 'false' ||
    lower === 'my_redis_url'
  ) {
    return { url: null, reason: 'unset' };
  }

  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') ||
      !parsed.hostname
    ) {
      return { url: null, reason: 'invalid' };
    }
    if (parsed.port) {
      const portNum = Number(parsed.port);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        return { url: null, reason: 'invalid' };
      }
    }
    return { url: candidate, reason: null };
  } catch {
    return { url: null, reason: 'invalid' };
  }
}

export class RealtimePubSubBridge {
  public readonly instanceId = crypto.randomUUID();
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private mode: PubSubMode = 'single-instance';
  private redisConfigured = false;
  private redisConnected = false;
  private readonly handlers = new Set<DeliveryHandler>();
  private readonly chatHandlers = new Set<ChatDeliveryHandler>();
  private initialized = false;

  public onRemoteBall(handler: DeliveryHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  public onRemoteChat(handler: ChatDeliveryHandler): () => void {
    this.chatHandlers.add(handler);
    return () => {
      this.chatHandlers.delete(handler);
    };
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    const { url: redisUrl, reason } = parseRedisUrl(process.env['REDIS_URL']);
    if (!redisUrl) {
      this.mode = 'single-instance';
      this.redisConfigured = false;
      this.redisConnected = false;
      if (reason === 'invalid') {
        console.warn(
          'Realtime pub/sub running in single-instance mode (REDIS_URL is not a valid redis:// or rediss:// URL).',
        );
      } else {
        console.log(
          'Realtime pub/sub running in single-instance mode (REDIS_URL not configured).',
        );
      }
      return;
    }

    this.redisConfigured = true;
    let pub: Redis | null = null;
    let sub: Redis | null = null;
    try {
      const commonOpts = {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
        retryStrategy: (times: number) => (times > 3 ? null : Math.min(times * 250, 1000)),
      };

      pub = new Redis(redisUrl, commonOpts);
      sub = new Redis(redisUrl, commonOpts);

      pub.on('error', (err) => {
        this.redisConnected = false;
        console.warn('Redis publisher warning:', err.message);
      });
      sub.on('error', (err) => {
        this.redisConnected = false;
        console.warn('Redis subscriber warning:', err.message);
      });
      sub.on('ready', () => {
        this.redisConnected = true;
      });
      sub.on('end', () => {
        this.redisConnected = false;
      });

      await Promise.all([pub.connect(), sub.connect()]);
      await sub.psubscribe(CHANNEL_PATTERN, CHAT_CHANNEL_PATTERN);

      sub.on('pmessage', (_pattern, channel, rawMessage) => {
        try {
          if (channel.startsWith(CHAT_CHANNEL_PREFIX)) {
            const parsed = JSON.parse(rawMessage) as RealtimeChatBroadcast;
            if (parsed.originInstanceId === this.instanceId) {
              return;
            }
            for (const handler of this.chatHandlers) {
              handler(parsed);
            }
            return;
          }

          const parsed = JSON.parse(rawMessage) as RealtimeBallBroadcast;
          // Ignore echoes published by this same instance (already delivered locally).
          if (parsed.originInstanceId === this.instanceId) {
            return;
          }
          for (const handler of this.handlers) {
            handler(parsed);
          }
        } catch (err) {
          console.warn('Failed to parse Redis pub/sub event:', err);
        }
      });

      this.publisher = pub;
      this.subscriber = sub;
      this.mode = 'redis';
      this.redisConnected = true;
      console.log('Realtime pub/sub connected to Redis for multi-instance fan-out.');
    } catch (error) {
      pub?.disconnect();
      sub?.disconnect();
      this.publisher = null;
      this.subscriber = null;
      this.mode = 'single-instance';
      this.redisConnected = false;
      console.warn(
        'Redis pub/sub unavailable; running in single-instance mode:',
        error instanceof Error ? error.message : 'Connection failed',
      );
    }
  }

  public async publishBall(event: Omit<RealtimeBallBroadcast, 'originInstanceId'>): Promise<void> {
    const payload: RealtimeBallBroadcast = {
      ...event,
      originInstanceId: this.instanceId,
    };

    if (this.mode !== 'redis' || !this.publisher || !this.redisConnected) {
      return;
    }

    try {
      await this.publisher.publish(
        `${CHANNEL_PREFIX}${event.matchId}`,
        JSON.stringify(payload),
      );
    } catch (error) {
      console.error(
        'Redis publish failed (local clients still delivered):',
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }

  public async publishChat(event: Omit<RealtimeChatBroadcast, 'originInstanceId'>): Promise<void> {
    const payload: RealtimeChatBroadcast = {
      ...event,
      originInstanceId: this.instanceId,
    };

    if (this.mode !== 'redis' || !this.publisher || !this.redisConnected) {
      return;
    }

    try {
      await this.publisher.publish(
        `${CHAT_CHANNEL_PREFIX}${event.matchId}`,
        JSON.stringify(payload),
      );
    } catch (error) {
      console.error(
        'Redis chat publish failed (local clients still delivered):',
        error instanceof Error ? error.message : 'Unknown error',
      );
    }
  }

  public getStatus(): PubSubStatus {
    return {
      mode: this.mode,
      redisConfigured: this.redisConfigured,
      redisConnected: this.redisConnected,
      instanceId: this.instanceId,
    };
  }

  public async close(): Promise<void> {
    const closing: Promise<unknown>[] = [];
    if (this.subscriber) {
      closing.push(this.subscriber.quit().catch(() => this.subscriber?.disconnect()));
      this.subscriber = null;
    }
    if (this.publisher) {
      closing.push(this.publisher.quit().catch(() => this.publisher?.disconnect()));
      this.publisher = null;
    }
    await Promise.all(closing);
    this.redisConnected = false;
    this.initialized = false;
  }
}
