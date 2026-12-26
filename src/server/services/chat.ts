import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { liveChatMessages, liveMatches, users } from '../../db/schema.ts';
import type { ChatHistoryResponseDTO, ChatMessageDTO } from '../../shared/chatTypes.ts';
import {
  isModerationConfigured,
  moderateChatMessage,
  ModerationError,
  type ChatModeratorFn,
} from './moderation.ts';

export class ChatServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ChatServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const MAX_CHAT_MESSAGE_LENGTH = 500;
const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 100;

/**
 * Strips control characters, zero-width evasion characters, script/style blocks,
 * and HTML tags so only safe plain text is ever moderated, stored, or broadcast.
 */
export function sanitizeChatText(rawInput: string): string {
  let cleaned = rawInput
    // Strip ASCII control chars except tab/newline
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Strip zero-width / bidi override chars used to evade moderation
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    // Remove script/style element bodies completely
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    // Remove any remaining HTML tags
    .replace(/<[^>]*>/g, '')
    // Strip dangerous URI schemes
    .replace(/\b(?:javascript|vbscript|data)\s*:/gi, '');

  // Collapse excessive whitespace and trim
  cleaned = cleaned.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();

  return cleaned.slice(0, MAX_CHAT_MESSAGE_LENGTH);
}

function mapChatRow(row: typeof liveChatMessages.$inferSelect): ChatMessageDTO {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    userName: row.userName,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getMatchChatHistory(
  matchId: string,
  limitParam?: number,
): Promise<ChatHistoryResponseDTO> {
  const [match] = await db
    .select({ id: liveMatches.id })
    .from(liveMatches)
    .where(eq(liveMatches.id, matchId))
    .limit(1);

  if (!match) {
    throw new ChatServiceError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found.`);
  }

  const limit = Math.min(
    MAX_HISTORY_LIMIT,
    Math.max(1, Number.isFinite(limitParam) ? Math.floor(limitParam!) : DEFAULT_HISTORY_LIMIT),
  );

  // Fetch newest N rows, then return in ascending chronological order for chat rendering.
  const rows = await db
    .select()
    .from(liveChatMessages)
    .where(eq(liveChatMessages.matchId, matchId))
    .orderBy(desc(liveChatMessages.createdAt))
    .limit(limit);

  rows.reverse();

  return {
    matchId,
    moderationConfigured: isModerationConfigured(),
    messages: rows.map(mapChatRow),
  };
}

export async function getMatchChatMessagesAsc(
  matchId: string,
  limit: number = 100,
): Promise<ChatMessageDTO[]> {
  const rows = await db
    .select()
    .from(liveChatMessages)
    .where(eq(liveChatMessages.matchId, matchId))
    .orderBy(asc(liveChatMessages.createdAt))
    .limit(Math.min(MAX_HISTORY_LIMIT, Math.max(1, limit)));

  return rows.map(mapChatRow);
}

export async function postModeratedChatMessage(
  params: {
    matchId: string;
    userId: string;
    rawText: string;
  },
  options?: {
    moderator?: ChatModeratorFn;
    broadcast?: (message: ChatMessageDTO) => void;
  },
): Promise<ChatMessageDTO> {
  // 1. Validate and sanitize text before hitting DB or moderation API.
  const sanitizedText = sanitizeChatText(params.rawText);
  if (!sanitizedText) {
    throw new ChatServiceError(
      400,
      'INVALID_MESSAGE',
      'Message must contain safe plain text (HTML/script content is not allowed).',
    );
  }

  // 2. Verify match exists in PostgreSQL.
  const [match] = await db
    .select({ id: liveMatches.id })
    .from(liveMatches)
    .where(eq(liveMatches.id, params.matchId))
    .limit(1);

  if (!match) {
    throw new ChatServiceError(404, 'MATCH_NOT_FOUND', `Match "${params.matchId}" not found.`);
  }

  // 3. Re-verify user exists in PostgreSQL and fetch authoritative username.
  const [dbUser] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);

  if (!dbUser) {
    throw new ChatServiceError(401, 'UNAUTHORIZED', 'Account no longer exists.');
  }

  // 4. Fail-closed server-side AI content moderation (BEFORE DB insert & broadcast!).
  const moderator = options?.moderator ?? moderateChatMessage;
  const verdict = await moderator(sanitizedText);

  if (!verdict.allowed) {
    throw new ModerationError(
      422,
      'MODERATION_REJECTED',
      `Message rejected by content moderation: ${verdict.reason}`,
      verdict.category,
    );
  }

  // 5. Persist approved message to PostgreSQL.
  const [inserted] = await db
    .insert(liveChatMessages)
    .values({
      matchId: match.id,
      userId: dbUser.id,
      userName: dbUser.name,
      text: sanitizedText,
      moderationStatus: 'APPROVED',
      createdAt: new Date(),
    })
    .returning();

  const messageDto = mapChatRow(inserted!);

  // 6. Broadcast strictly to subscribers of this matchId.
  if (options?.broadcast) {
    options.broadcast(messageDto);
  }

  return messageDto;
}
