import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Clock,
  Loader2,
  Lock,
  MessagesSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import {
  ApiClientError,
  fetchChatHistoryApi,
  postChatMessageApi,
} from '../services/api.ts';
import type { ChatMessageDTO } from '../shared/chatTypes.ts';
import type { AppPage } from '../types/navigation.ts';

interface FanChatPageProps {
  onNavigate: (page: AppPage) => void;
}

const MAX_LENGTH = 500;

interface FeedbackNotice {
  kind: 'moderation' | 'rate_limit' | 'unavailable' | 'error';
  title: string;
  detail: string;
}

function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function FanChatPage({ onNavigate }: FanChatPageProps) {
  const { user, isAuthenticated, token, logout } = useAuth();

  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [moderationConfigured, setModerationConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  const [draft, setDraft] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<FeedbackNotice | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const appendUniqueMessage = useCallback((incoming: ChatMessageDTO) => {
    setMessages((prev) => {
      if (prev.some((item) => item.id === incoming.id)) {
        return prev;
      }
      const next = [...prev, incoming].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
      return next;
    });
  }, []);

  const {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    loading: matchesLoading,
    connectionState,
    reconnectAttempt,
    refresh: refreshMatch,
  } = useLiveMatch({
    includeBalls: false,
    onChatMessage: appendUniqueMessage,
  });

  const activeMatchId = activeMatch?.matchId ?? selectedMatchId ?? 'demo';

  const loadHistory = useCallback(async () => {
    if (!activeMatchId) return;
    setLoading(true);
    try {
      const res = await fetchChatHistoryApi(activeMatchId, 50);
      setMessages(res.messages);
      setModerationConfigured(res.moderationConfigured);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load chat messages.');
    } finally {
      setLoading(false);
    }
  }, [activeMatchId]);

  // Reset thread & feedback cleanly on match switch to enforce room isolation visually.
  useEffect(() => {
    setMessages([]);
    setFeedback(null);
    setDraft('');
    void loadHistory();
  }, [activeMatchId, loadHistory]);

  // Keep latest incoming messages in view.
  useEffect(() => {
    if (messages.length > 0) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length]);

  // Live countdown timer after a 429 rate-limit response.
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const handle = window.setTimeout(() => {
      setCooldownSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(handle);
  }, [cooldownSeconds]);

  const handleSend = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !token || sending || cooldownSeconds > 0) return;

    setSending(true);
    setFeedback(null);

    try {
      const res = await postChatMessageApi(activeMatchId, token, trimmed);
      appendUniqueMessage(res.message);
      setDraft('');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.status === 401) {
          logout();
          setFeedback({
            kind: 'error',
            title: 'Session expired',
            detail: 'Please sign in again to post in fan chat.',
          });
          return;
        }

        if (err.status === 429) {
          const wait = err.retryAfterSeconds ?? 10;
          setCooldownSeconds(wait);
          setFeedback({
            kind: 'rate_limit',
            title: 'Slow down — rate limit reached',
            detail: `You can send up to 5 messages every 10 seconds. Try again in ${wait}s.`,
          });
          return;
        }

        if (err.status === 422) {
          setFeedback({
            kind: 'moderation',
            title: err.category
              ? `Message blocked (${err.category.replace(/_/g, ' ')})`
              : 'Message rejected by moderation',
            detail: err.message,
          });
          return;
        }

        if (err.status === 503 || err.status === 504 || err.code === 'MODERATION_UNAVAILABLE') {
          setFeedback({
            kind: 'unavailable',
            title: 'Moderation service unavailable',
            detail: err.message,
          });
          return;
        }

        setFeedback({
          kind: 'error',
          title: 'Could not send message',
          detail: err.message,
        });
        return;
      }

      setFeedback({
        kind: 'error',
        title: 'Network error',
        detail:
          err instanceof Error ? err.message : 'Unable to send your message right now.',
      });
    } finally {
      setSending(false);
    }
  };

  const handleRefreshAll = async () => {
    await Promise.all([refreshMatch(), loadHistory()]);
  };

  return (
    <ModuleShell
      sectionLabel="Community"
      title="Fan Chat"
      description="Live match-scoped discussion room with PostgreSQL persistence, WebSocket delivery, 5 messages / 10s rate limiting, and fail-closed server-side AI moderation."
      endpoint="POST /api/matches/:id/chat"
      onNavigate={onNavigate}
    >
      {/* Match Selector & Connection Strip */}
      <SurfaceCard tone="navy" className="mb-6 p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {matches.length > 1 ? (
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="font-medium uppercase tracking-wider text-slate-400">
                    Match Room
                  </span>
                  <select
                    value={activeMatchId}
                    onChange={(e) => setSelectedMatchId(e.target.value)}
                    className="rounded-lg border border-white/15 bg-[#0C172B] px-3 py-1.5 text-sm font-medium text-white focus:border-[#3B82F6] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/40"
                  >
                    {matches.map((match) => (
                      <option key={match.matchId} value={match.matchId}>
                        {match.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="font-display text-lg font-bold text-white truncate">
                  {activeMatch?.name ?? 'Loading match room...'}
                </p>
              )}

              <ConnectionStatus
                state={connectionState}
                reconnectAttempt={reconnectAttempt}
                onSignInClick={() => onNavigate('auth')}
              />
            </div>

            {activeMatch ? (
              <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <p className="font-mono text-2xl font-bold tabular-nums text-white sm:text-3xl">
                  {activeMatch.battingTeam}{' '}
                  <span className="text-[#FACC15]">{activeMatch.scoreLabel}</span>
                </p>
                <p className="font-mono text-sm tabular-nums text-slate-300">
                  Inn {activeMatch.currentInnings} · {activeMatch.overs} ov
                </p>
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  {moderationConfigured ? (
                    <>
                      <ShieldCheck
                        className="h-3.5 w-3.5 text-emerald-400"
                        aria-hidden="true"
                      />
                      AI moderation active
                    </>
                  ) : (
                    <>
                      <ShieldAlert
                        className="h-3.5 w-3.5 text-amber-400"
                        aria-hidden="true"
                      />
                      AI moderation unavailable (posts blocked)
                    </>
                  )}
                </p>
              </div>
            ) : null}
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => void handleRefreshAll()}
            disabled={loading || matchesLoading}
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </div>
      </SurfaceCard>

      {/* Honest moderation outage notice */}
      {!moderationConfigured ? (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-400/40 bg-amber-950/60 px-5 py-4 text-sm text-amber-100"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="font-semibold text-amber-200">
              Content moderation is not operational
            </p>
            <p className="mt-0.5 text-amber-100/90">
              <span className="font-mono text-xs">GEMINI_API_KEY</span> is missing on the
              server. New chat messages are strictly blocked until moderation is restored.
            </p>
          </div>
        </div>
      ) : null}

      {/* Chat Room Container */}
      <div className="grid gap-6 lg:grid-cols-12">
        <SurfaceCard tone="white" className="flex flex-col overflow-hidden lg:col-span-8">
          {/* Room Header */}
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                Room: {activeMatchId}
              </h2>
              <p className="text-xs text-slate-500">
                Messages are strictly isolated to this match.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {messages.length} shown
            </span>
          </div>

          {/* Scrollable Message Thread */}
          <div
            className="flex-1 overflow-y-auto px-5 py-5"
            style={{ minHeight: '340px', maxHeight: '480px' }}
            aria-live="polite"
            aria-label="Live fan chat messages"
          >
            {loading && messages.length === 0 ? (
              <LoadingState label="Loading match room messages..." />
            ) : loadError && messages.length === 0 ? (
              <ErrorState
                title="Unable to load fan chat"
                message={loadError}
                onRetry={() => void loadHistory()}
              />
            ) : messages.length === 0 ? (
              <EmptyState
                icon={<MessagesSquare className="h-6 w-6" aria-hidden="true" />}
                title="No messages yet"
                description="Be the first fan to react to this match. Friendly sports banter is welcome; abusive content is blocked automatically."
              />
            ) : (
              <ul className="space-y-3">
                {messages.map((msg) => {
                  const isMine = Boolean(user && msg.userId === user.id);
                  return (
                    <li
                      key={msg.id}
                      className={`rounded-xl border px-4 py-3 ${
                        isMine
                          ? 'ml-auto max-w-[88%] border-[#2563EB]/25 bg-blue-50/75'
                          : 'mr-auto max-w-[88%] border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span
                          className={`text-xs font-bold ${
                            isMine ? 'text-[#1D4ED8]' : 'text-slate-900'
                          }`}
                        >
                          {msg.userName}
                          {isMine ? ' (You)' : ''}
                        </span>
                        <time
                          dateTime={msg.createdAt}
                          className="font-mono text-[11px] tabular-nums text-slate-500"
                        >
                          {formatMessageTime(msg.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
                        {msg.text}
                      </p>
                    </li>
                  );
                })}
                <div ref={threadEndRef} />
              </ul>
            )}
          </div>

          {/* Feedback Alert (Moderation 422 / Rate Limit 429 / Outage 503) */}
          {feedback ? (
            <div
              role="alert"
              className={`mx-5 mb-3 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm ${
                feedback.kind === 'rate_limit'
                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {feedback.kind === 'rate_limit' ? (
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
              ) : feedback.kind === 'moderation' ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="font-semibold">{feedback.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed opacity-90">
                  {feedback.detail}
                  {feedback.kind === 'rate_limit' && cooldownSeconds > 0
                    ? ` (${cooldownSeconds}s remaining)`
                    : ''}
                </p>
              </div>
            </div>
          ) : null}

          {/* Composer */}
          <div className="border-t border-slate-200 bg-white px-5 py-4">
            {!isAuthenticated ? (
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                <p className="inline-flex items-center gap-2 text-sm text-slate-600">
                  <Lock className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
                  Sign in to post messages and receive live WebSocket chat updates.
                </p>
                <Button variant="primary" size="sm" onClick={() => onNavigate('auth')}>
                  Sign In
                </Button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSend(e)} className="space-y-2.5">
                <div className="flex flex-col gap-3 sm:flex-row">
                  <label htmlFor="fan-chat-input" className="sr-only">
                    Chat message
                  </label>
                  <input
                    id="fan-chat-input"
                    type="text"
                    value={draft}
                    maxLength={MAX_LENGTH}
                    disabled={sending || cooldownSeconds > 0}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      cooldownSeconds > 0
                        ? `Rate limited — wait ${cooldownSeconds}s...`
                        : 'Share your reaction to the match...'
                    }
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={sending || cooldownSeconds > 0 || draft.trim().length === 0}
                  >
                    {sending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        Checking...
                      </>
                    ) : cooldownSeconds > 0 ? (
                      <>
                        <Clock className="h-4 w-4" aria-hidden="true" />
                        Wait {cooldownSeconds}s
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" aria-hidden="true" />
                        Send
                      </>
                    )}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    Moderated server-side before saving. Plain text only (max 5 msgs / 10s).
                  </span>
                  <span className="font-mono tabular-nums">
                    {draft.length}/{MAX_LENGTH}
                  </span>
                </div>
              </form>
            )}
          </div>
        </SurfaceCard>

        {/* Room Guidelines Sidebar */}
        <SurfaceCard tone="navy" className="p-6 lg:col-span-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#FACC15]">
            Room Safeguards
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold text-white">
            Chat Rules
          </h2>

          <ul className="mt-5 space-y-4 border-t border-white/10 pt-5 text-sm text-slate-300">
            <li className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-semibold text-white">Fail-Closed AI Moderation</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Every message is inspected on the server before storage. Hate speech,
                  harassment, threats, vulgar abuse, and spam return HTTP 422 and are never
                  broadcast.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#FACC15]" aria-hidden="true" />
              <div>
                <p className="font-semibold text-white">Strict Rate Limit</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Maximum 5 messages per user every 10 seconds to keep the feed readable
                  during big moments.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#3B82F6]" aria-hidden="true" />
              <div>
                <p className="font-semibold text-white">XSS-Safe & Isolated</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  HTML tags and script payloads are stripped server-side, and messages are
                  only broadcast to subscribers of this exact match ID.
                </p>
              </div>
            </li>
          </ul>
        </SurfaceCard>
      </div>
    </ModuleShell>
  );
}
